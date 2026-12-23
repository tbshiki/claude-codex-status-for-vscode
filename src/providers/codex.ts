import { readFile } from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  NetworkError,
  NotAuthenticatedError,
  ProviderUsage,
  RateLimitError,
  UsageLimit,
  UsageProvider,
  parseRetryAfter,
} from './types';

const CODEX_REQUEST_TIMEOUT_MS = 15_000;
/** 使用状況レスポンスの受信上限(バイト)。通常は数KBのため、異常応答からメモリを守る保険。 */
const MAX_RESPONSE_BYTES = 1_000_000;

interface CodexRateLimitWindow {
  usedPercent?: unknown;
  resetsAt?: unknown;
  windowDurationMins?: unknown;
}

interface CodexRateLimitSnapshot {
  primary?: CodexRateLimitWindow | null;
  secondary?: CodexRateLimitWindow | null;
  individualLimit?: {
    remainingPercent?: unknown;
    resetsAt?: unknown;
  } | null;
}

interface CodexRateLimitResponse {
  rateLimits?: CodexRateLimitSnapshot;
  rateLimitsByLimitId?: Record<string, CodexRateLimitSnapshot> | null;
}

interface CodexAuthFile {
  tokens?: {
    access_token?: unknown;
    account_id?: unknown;
  };
  access_token?: unknown;
  account_id?: unknown;
}

/** OpenAI Codex のローカル認証情報を使い、使用状況 API から取得する。 */
export class CodexProvider implements UsageProvider {
  readonly id = 'codex' as const;
  readonly label = 'Codex';
  readonly icon = '$(zap)';

  /** @param extensionVersion User-Agent に載せる拡張機能の実バージョン。 */
  constructor(private readonly extensionVersion: string) {}

  async fetchUsage(): Promise<ProviderUsage> {
    const auth = await readCodexAuth(this.getCredentialsPath());
    const response = await requestWhamUsage(auth, this.extensionVersion);
    return normalizeCodexUsage(response);
  }

  /** 認証情報ファイルの場所(設定の指定を優先)。 */
  getCredentialsPath(): string {
    return resolveCodexAuthPath();
  }
}

/** WHAM の直接レスポンスと app-server 形式の両方を受け付ける。 */
export function normalizeCodexUsage(raw: unknown): ProviderUsage {
  if (isRecord(raw) && isRecord(raw.rate_limit)) {
    return normalizeWhamUsage(raw.rate_limit);
  }
  return normalizeCodexRateLimits(raw);
}

function normalizeWhamUsage(raw: Record<string, any>): ProviderUsage {
  const limits: UsageLimit[] = [];
  appendWhamWindow(limits, raw.primary_window, true);
  appendWhamWindow(limits, raw.secondary_window, false);
  if (limits.length === 0) {
    throw new Error('Codex の利用状況にレート制限枠がありません');
  }
  return { limits };
}

function appendWhamWindow(
  limits: UsageLimit[],
  value: unknown,
  primary: boolean
): void {
  if (!isRecord(value) || typeof value.used_percent !== 'number') {
    return;
  }
  const usedPercent = clampPercent(value.used_percent);
  const windowSeconds = typeof value.limit_window_seconds === 'number' && value.limit_window_seconds > 0
    ? value.limit_window_seconds
    : undefined;
  const isFiveHour = primary && windowSeconds === 18_000;
  const isSevenDay = !primary && windowSeconds === 604_800;
  // 第2枠の長さが7日でないと分かっているときは、「週」と決めつけず実際の長さで表す。
  // 長さが分からないときは、従来どおり週の枠として扱う。
  const other = !primary && !isSevenDay ? windowName(windowSeconds) : undefined;
  const shortLabel = isFiveHour
    ? '5h'
    : isSevenDay
      ? '7d'
      : primary
        ? '全体'
        : other?.shortLabel ?? '7d';
  const label = isFiveHour
    ? 'セッション(5h)'
    : isSevenDay
      ? '週'
      : primary
        ? '全体'
        : other?.label ?? '週';
  const resetsAt = toIsoTimestamp(value.reset_at) ?? toIsoTimestampAfter(value.reset_after_seconds);
  // 表示側の契約に合わせ、他プロバイダと同じ「使用率」で格納する。
  limits.push({
    label,
    shortLabel,
    utilization: usedPercent,
    resetsAt,
    primary,
    active: usedPercent > 0,
  });
}

/** 枠の長さ(秒)を「30d / 30日」「12h / 12時間」の名前にする。割り切れなければ undefined。 */
function windowName(
  seconds: number | undefined
): { shortLabel: string; label: string } | undefined {
  if (seconds === undefined) {
    return undefined;
  }
  if (seconds % 86_400 === 0) {
    const days = seconds / 86_400;
    return { shortLabel: `${days}d`, label: `${days}日` };
  }
  if (seconds % 3_600 === 0) {
    const hours = seconds / 3_600;
    return { shortLabel: `${hours}h`, label: `${hours}時間` };
  }
  return undefined;
}

/**
 * Codex の非公開プロトコルを表示側の共通形式へ変換する。
 * 複数バケットがある新形式を優先し、旧形式の rateLimits にも対応する。
 */
export function normalizeCodexRateLimits(raw: unknown): ProviderUsage {
  if (!isRecord(raw)) {
    throw new Error('Codex の利用状況レスポンス形式が不正です');
  }

  const response = raw as CodexRateLimitResponse;
  const mappedBuckets = response.rateLimitsByLimitId && isRecord(response.rateLimitsByLimitId)
    ? Object.values(response.rateLimitsByLimitId)
    : [];
  const buckets = mappedBuckets.length > 0
    ? mappedBuckets
    : response.rateLimits
      ? [response.rateLimits]
      : [];

  const limits: UsageLimit[] = [];
  for (const bucket of buckets) {
    if (!isRecord(bucket)) {
      continue;
    }
    appendWindow(limits, bucket.primary, '5h', '5時間');
    appendWindow(limits, bucket.secondary, '7d', '週');

    const individual = bucket.individualLimit;
    if (isRecord(individual) && typeof individual.remainingPercent === 'number') {
      const resetsAt = toIsoTimestamp(individual.resetsAt);
      limits.push({
        label: '契約枠',
        shortLabel: 'plan',
        utilization: clampPercent(100 - individual.remainingPercent),
        resetsAt,
        primary: false,
        active: true,
      });
    }
  }

  if (limits.length === 0) {
    throw new Error('Codex の利用状況にレート制限枠がありません');
  }
  return { limits };
}

function appendWindow(
  limits: UsageLimit[],
  value: unknown,
  fallbackShortLabel: string,
  fallbackLabel: string
): void {
  if (!isRecord(value) || typeof value.usedPercent !== 'number') {
    return;
  }
  const duration = typeof value.windowDurationMins === 'number'
    ? value.windowDurationMins
    : undefined;
  const shortLabel = duration === 10080 ? '7d' : duration === 300 ? '5h' : fallbackShortLabel;
  const label = duration === 10080 ? '週' : duration === 300 ? 'セッション(5h)' : fallbackLabel;
  const utilization = clampPercent(value.usedPercent);
  limits.push({
    label,
    shortLabel,
    utilization,
    resetsAt: toIsoTimestamp(value.resetsAt),
    primary: shortLabel === '5h' || shortLabel === '7d',
    active: utilization > 0,
  });
}

async function readCodexAuth(authPath: string): Promise<{ accessToken: string; accountId?: string }> {
  let raw: string;
  try {
    raw = await readFile(authPath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new NotAuthenticatedError(
        'credentialsMissing',
        `Codex の auth.json が見つかりません (${authPath})`,
        'Codex CLI で codex login を実行してください。' +
          '保存先が異なる場合は設定 claudeCodexStatus.codex.authPath でパスを指定できます。'
      );
    }
    throw new NotAuthenticatedError(
      'credentialsUnreadable',
      `Codex の auth.json を読み取れませんでした (${code ?? (err instanceof Error ? err.message : String(err))})`,
      'ファイルのアクセス権限を確認してください。'
    );
  }

  let auth: CodexAuthFile;
  try {
    auth = JSON.parse(raw) as CodexAuthFile;
  } catch {
    throw new NotAuthenticatedError(
      'credentialsInvalid',
      `Codex の auth.json の JSON を解析できませんでした (${authPath})`,
      'ファイルが壊れている可能性があります。codex login をやり直すと再作成されます。'
    );
  }
  const accessToken = typeof auth.tokens?.access_token === 'string'
    ? auth.tokens.access_token
    : typeof auth.access_token === 'string'
      ? auth.access_token
      : undefined;
  const accountId = typeof auth.tokens?.account_id === 'string'
    ? auth.tokens.account_id
    : typeof auth.account_id === 'string'
      ? auth.account_id
      : undefined;
  if (!accessToken) {
    throw new NotAuthenticatedError(
      'tokenMissing',
      'Codex の auth.json にアクセストークンがありません',
      'codex login で再認証してください。'
    );
  }
  return { accessToken, accountId };
}

async function requestWhamUsage(
  auth: { accessToken: string; accountId?: string },
  extensionVersion: string
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CODEX_REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/json',
      'User-Agent': `claude-codex-status/${extensionVersion}`,
    };
    if (auth.accountId) {
      headers['ChatGPT-Account-Id'] = auth.accountId;
    }
    const response = await connect(headers, controller.signal);
    if (response.status === 401 || response.status === 403) {
      throw new NotAuthenticatedError(
        'tokenRejected',
        `Codex のアクセストークンが拒否されました (HTTP ${response.status})`,
        'トークンが失効している可能性があります。codex login で再認証してください。'
      );
    }
    if (response.status === 429) {
      throw new RateLimitError(
        'Codex のレート制限により取得できませんでした',
        parseRetryAfter(response.headers.get('retry-after'))
      );
    }
    if (!response.ok) {
      throw new Error(`Codex の使用状況取得に失敗しました (HTTP ${response.status})`);
    }
    let text: string;
    try {
      text = await readLimitedText(response);
    } catch (err) {
      if (isAbort(err)) {
        throw new NetworkError('Codex の使用状況取得がタイムアウトしました');
      }
      if (err instanceof ResponseTooLargeError) {
        throw new Error(err.message);
      }
      // ヘッダは届いたが、本文の途中で切れた。一時的な接続の問題として扱う。
      const cause = err instanceof Error ? err.message : String(err);
      throw new NetworkError(`Codex の応答の受信中に接続が切れました (${cause})`);
    }
    try {
      return JSON.parse(text);
    } catch {
      // 応答は届いているので接続の問題ではない。API 仕様変更の疑いとして扱う。
      throw new Error('Codex のレスポンスのJSON解析に失敗しました');
    }
  } finally {
    clearTimeout(timer);
  }
}

class ResponseTooLargeError extends Error {
  constructor() {
    super('レスポンスサイズが上限を超えました');
    this.name = 'ResponseTooLargeError';
  }
}

/**
 * 本文を MAX_RESPONSE_BYTES まで読む。超えたら読むのをやめて ResponseTooLargeError を投げる。
 * バイト列のまま集めてから UTF-8 として読む(境界をまたぐ多バイト文字を壊さない)。
 */
async function readLimitedText(response: Response): Promise<string> {
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    received += value.byteLength;
    if (received > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * fetch 自体の失敗(DNS・接続拒否・TLS・タイムアウト)だけを NetworkError にする。
 * HTTP 応答が返った時点の異常は呼び出し側で HTTP ステータスとして扱う。
 */
async function connect(
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<Response> {
  try {
    // リダイレクトは追わない(Authorization ヘッダのトークンを別のホストへ送らない)。
    // 3xx はそのまま返り、呼び出し側で HTTP エラー(取得失敗)として扱われる。
    // Claude 側の https.request も、もともとリダイレクトを追わない。
    return await fetch('https://chatgpt.com/backend-api/wham/usage', {
      headers,
      signal,
      redirect: 'manual',
    });
  } catch (err) {
    if (isAbort(err)) {
      throw new NetworkError('Codex の使用状況取得がタイムアウトしました');
    }
    // 原因(fetch failed 等)はツールチップで確認できるよう残す。トークンは含まれない。
    const cause = err instanceof Error ? err.message : String(err);
    throw new NetworkError(`Codex に接続できませんでした (${cause})`);
  }
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function resolveCodexAuthPath(): string {
  const cfg = vscode.workspace.getConfiguration('claudeCodexStatus');
  const override = cfg.get<string>('codex.authPath', '').trim();
  return override || path.join(os.homedir(), '.codex', 'auth.json');
}

function toIsoTimestamp(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toIsoTimestampAfter(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return new Date(Date.now() + value * 1000).toISOString();
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
