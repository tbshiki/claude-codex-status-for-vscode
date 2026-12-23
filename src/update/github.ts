/**
 * GitHub Releases から最新版の情報と .vsix を取得する。
 * VSCode API に依存しない(単体で動かして確かめられるようにする)。利用者に見せる文言の翻訳は、
 * UpdateError の template と args を使って呼び出し側(checker)で行う。
 *
 * - 通信先は api.github.com(最新リリースの情報)と github.com(.vsix の取得。
 *   GitHub の配信用ホストへリダイレクトされる)だけ。トークンなどの認証情報は送らない。
 * - API の応答は信用しすぎない。タグ名・ダウンロード先・ハッシュは形式を確かめてから使い、
 *   リリースの本文(利用者向けの文章)は扱わない。
 */
import { createHash } from 'crypto';

const API_BASE = 'https://api.github.com';
const API_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** .vsix の上限。現在は 30KB 程度なので、これを超えるものは想定外として扱う。 */
const MAX_VSIX_BYTES = 20 * 1024 * 1024;

export interface GitHubRepository {
  owner: string;
  repo: string;
}

export interface ReleaseAsset {
  name: string;
  /** https://github.com/<owner>/<repo>/releases/download/... に限る。 */
  downloadUrl: string;
  size: number;
  /** GitHub が計算した SHA-256(小文字の16進)。 */
  sha256: string;
}

export interface LatestRelease {
  /** 先頭の v を除いた版(例: "0.2.15")。 */
  version: string;
  tagName: string;
  /** リリースのページ。API の値は使わず、検証済みのタグ名から組み立てる。 */
  pageUrl: string;
  /** 公開された日時(epoch ミリ秒)。読めなければ undefined。 */
  publishedAt?: number;
  /** インストールに使える .vsix。見つからない・検証できない場合は undefined。 */
  vsix?: ReleaseAsset;
}

/**
 * 利用者に見せる失敗。message は英語で、template(英語の文言。{0} から順に args を埋める)を
 * キーにして l10n/ の訳を引ける。
 */
export class UpdateError extends Error {
  readonly args: (string | number)[];

  constructor(
    readonly template: string,
    ...args: (string | number)[]
  ) {
    super(template.replace(/\{(\d+)\}/g, (match, index) => String(args[Number(index)] ?? match)));
    this.name = 'UpdateError';
    this.args = args;
  }
}

/** GitHub API のレート制限(未認証は IP ごとに 60 回/時)に掛かった。 */
export class GitHubRateLimitError extends UpdateError {
  constructor() {
    super('The GitHub API is rate limiting requests. Please try again later.');
    this.name = 'GitHubRateLimitError';
  }
}

/**
 * package.json の repository(文字列、または { url })から GitHub のリポジトリを取り出す。
 * GitHub の https の URL でなければ undefined(アップデートの確認をしない)。
 */
export function parseGitHubRepository(repository: unknown): GitHubRepository | undefined {
  const url =
    typeof repository === 'string'
      ? repository
      : isRecord(repository) && typeof repository.url === 'string'
        ? repository.url
        : undefined;
  if (!url) {
    return undefined;
  }
  const match =
    /^(?:git\+)?https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      url.trim()
    );
  return match ? { owner: match[1], repo: match[2] } : undefined;
}

/** "0.2.15" / "v0.2.15" を数値の組にする。それ以外の形式(プレリリース等)は undefined。 */
export function parseVersion(value: string): [number, number, number] | undefined {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(value.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/**
 * 公開から cooldownMs たつまでの残り時間(ミリ秒)。たっていれば 0。
 * 公開日時が分からない、または未来(時計のずれ)のときは、待つ側に倒す(最大 cooldownMs)。
 */
export function remainingCooldownMs(
  publishedAt: number | undefined,
  now: number,
  cooldownMs: number
): number {
  if (publishedAt === undefined) {
    return cooldownMs;
  }
  const age = now - publishedAt;
  return age >= cooldownMs ? 0 : Math.min(cooldownMs, cooldownMs - age);
}

/** a が b より新しければ正、同じなら 0、古ければ負。どちらかが解析できなければ undefined。 */
export function compareVersions(a: string, b: string): number | undefined {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) {
    return undefined;
  }
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) {
      return pa[i] - pb[i];
    }
  }
  return 0;
}

/**
 * 最新のリリース(下書きとプレリリースを除く)を取得する。
 * @param assetBaseName .vsix の名前の先頭(package.json の name)。`<name>-<version>.vsix` だけを使う。
 */
export function fetchLatestRelease(
  repository: GitHubRepository,
  assetBaseName: string,
  userAgent: string
): Promise<LatestRelease> {
  const { owner, repo } = repository;
  const url = `${API_BASE}/repos/${owner}/${repo}/releases/latest`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': userAgent,
  };
  const failures = {
    timeout: () => new UpdateError('Fetching the latest release timed out'),
    connect: (cause: string) =>
      new UpdateError('Could not connect to GitHub to fetch the latest release ({0})', cause),
  };
  return withTimeout(API_TIMEOUT_MS, failures, async (signal) => {
    const response = await fetch(url, { headers, signal });
    if (
      response.status === 429 ||
      (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
    ) {
      throw new GitHubRateLimitError();
    }
    if (response.status === 404) {
      throw new UpdateError('No published release was found');
    }
    if (!response.ok) {
      throw new UpdateError('Could not fetch the latest release (HTTP {0})', response.status);
    }
    const raw: unknown = await response.json().catch((err: unknown) => {
      if (isAbort(err)) {
        throw err;
      }
      throw new UpdateError('Could not parse the latest release response');
    });
    if (!isRecord(raw) || typeof raw.tag_name !== 'string') {
      throw new UpdateError('The latest release response has no tag name');
    }
    const tagName = raw.tag_name;
    const parsed = parseVersion(tagName);
    if (!parsed) {
      throw new UpdateError('The latest release has an unexpected tag name');
    }
    const version = parsed.join('.');
    const publishedAt =
      typeof raw.published_at === 'string' ? Date.parse(raw.published_at) : Number.NaN;
    return {
      version,
      tagName,
      pageUrl: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tagName)}`,
      publishedAt: Number.isFinite(publishedAt) ? publishedAt : undefined,
      vsix: pickVsixAsset(raw.assets, repository, `${assetBaseName}-${version}.vsix`),
    };
  });
}

/**
 * .vsix をダウンロードし、GitHub が示す SHA-256 と一致した場合だけ中身を返す。
 * 一致しなければ例外を投げる(途中で壊れた・差し替えられたファイルは使わない)。
 */
export function downloadVerifiedAsset(
  asset: ReleaseAsset,
  userAgent: string
): Promise<Uint8Array> {
  const tooLarge = () => new UpdateError('Canceled because the .vsix is larger than expected');
  if (asset.size > MAX_VSIX_BYTES) {
    return Promise.reject(tooLarge());
  }
  const headers = { Accept: 'application/octet-stream', 'User-Agent': userAgent };
  const failures = {
    timeout: () => new UpdateError('Downloading the .vsix timed out'),
    connect: (cause: string) =>
      new UpdateError('Could not connect to GitHub to download the .vsix ({0})', cause),
  };
  return withTimeout(DOWNLOAD_TIMEOUT_MS, failures, async (signal) => {
    // github.com から GitHub の配信用ホストへリダイレクトされる。
    // 中身は最後に SHA-256 で確かめるため、リダイレクト先のホストは限定しない。
    const response = await fetch(asset.downloadUrl, { headers, signal, redirect: 'follow' });
    if (!response.ok) {
      throw new UpdateError('Could not download the .vsix (HTTP {0})', response.status);
    }
    if (!response.url.startsWith('https://')) {
      throw new UpdateError('Canceled because the .vsix download location is not https');
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_VSIX_BYTES) {
      throw tooLarge();
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== asset.sha256) {
      throw new UpdateError(
        'Canceled because the .vsix hash (SHA-256) does not match the value in the release'
      );
    }
    return bytes;
  });
}

/**
 * assets から `<name>-<version>.vsix` と名前が完全に一致するものを選ぶ
 * (別の拡張機能の .vsix を誤って添付しても、それを導入しないため)。
 * ダウンロード先が同じリポジトリのリリースでないもの、SHA-256 が無いものは使わない。
 */
function pickVsixAsset(
  assets: unknown,
  repository: GitHubRepository,
  expectedName: string
): ReleaseAsset | undefined {
  if (!Array.isArray(assets)) {
    return undefined;
  }
  for (const item of assets) {
    if (!isRecord(item) || item.state !== 'uploaded' || item.name !== expectedName) {
      continue;
    }
    const downloadUrl = normalizeDownloadUrl(item.browser_download_url, repository);
    const sha256 =
      typeof item.digest === 'string'
        ? /^sha256:([0-9a-f]{64})$/i.exec(item.digest)?.[1]
        : undefined;
    const size = item.size;
    if (!downloadUrl || !sha256 || typeof size !== 'number' || !Number.isFinite(size) || size <= 0) {
      return undefined;
    }
    return { name: expectedName, downloadUrl, size, sha256: sha256.toLowerCase() };
  }
  return undefined;
}

/**
 * ダウンロード先が https://github.com/<owner>/<repo>/releases/download/ の下にあることを、
 * URL として正規化(`..` や `%2e%2e` の解決を含む)したうえで確かめる。
 */
function normalizeDownloadUrl(value: unknown, repository: GitHubRepository): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const prefix = `/${repository.owner}/${repository.repo}/releases/download/`;
  if (url.origin !== 'https://github.com' || !url.pathname.startsWith(prefix)) {
    return undefined;
  }
  return url.href;
}

/**
 * 本文の読み取りまで含めて timeoutMs で打ち切る。
 * fetch 自体の失敗(DNS・接続拒否・TLS)とタイムアウトは、原因の分かる文言にして投げ直す。
 */
async function withTimeout<T>(
  timeoutMs: number,
  failures: { timeout: () => UpdateError; connect: (cause: string) => UpdateError },
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } catch (err) {
    if (isAbort(err)) {
      throw failures.timeout();
    }
    if (err instanceof TypeError) {
      // fetch の接続失敗は TypeError('fetch failed') になる。cause に詳しい原因が入る。
      const detail = (err as { cause?: unknown }).cause;
      const cause = detail instanceof Error ? detail.message : err.message;
      throw failures.connect(cause);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
