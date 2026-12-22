import { createHash } from 'crypto';
import { ProviderId, ProviderUsage, UsageLimit } from './providers/types';

/**
 * 取得結果と 429 の待機を、同じ端末で開いている VSCode のウィンドウどうしで共有する。
 *
 * 置き場所は globalState。VSCode は globalState を手元(クライアント側)の1か所に保存し、
 * 変更を他のウィンドウへ非同期に反映する。反映までの間は古い値が見えるため、
 * 「同時に送らない」ことは保証しない(重複を大きく減らすことが目的)。
 *
 * 保存するのは、枠の名前・使用率・リセット時刻と、取得や待機の時刻だけ。
 * トークン、そのハッシュ、アカウントの情報、エラーの本文は保存しない。
 */

/** vscode.Memento のうち使う部分。テストで差し替えられるよう、必要なものだけに絞る。 */
export interface SharedMemento {
  keys(): readonly string[];
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
}

export interface SharedUsage {
  usage: ProviderUsage;
  /** 送り始めた時刻。取得間隔がたったかはこちらで見る(応答の遅さに左右されない)。 */
  startedAt: number;
  /** 応答を受け取った時刻。「最終取得」として表示する。 */
  fetchedAt: number;
}

export interface SharedBackoff {
  /** 待機が明ける時刻。 */
  until: number;
  /** 続けて 429 を受けた回数。待ち時間を倍にしていくために使う。 */
  failures: number;
  /** 429 を受けた時刻。 */
  at: number;
}

export interface SharedRecord {
  usage?: SharedUsage;
  backoff?: SharedBackoff;
  /** どれかのウィンドウが取得中なら、その送り始めの時刻。 */
  claimedAt?: number;
}

const KEY_PREFIX = 'sharedUsage.v1.';
/**
 * 「取得中」の印を信じる時間。リクエストのタイムアウト(10〜15秒)より長くする。
 * 取得の途中でウィンドウが閉じると印が残るため、これを過ぎたら無視する。
 */
const CLAIM_TTL_MS = 20_000;
/** これより長い待機は壊れた値とみなす。429 の待ち時間の上限(1時間)に合わせる。 */
const MAX_BACKOFF_MS = 60 * 60_000;
/** 待機が明けてからこの時間がたったら、続けて失敗した回数を引き継がない。 */
const BACKOFF_MEMORY_MS = 15 * 60_000;
/** 使われなくなった接続先(作り直したコンテナなど)の記録を消すまでの時間。 */
const RETENTION_MS = 7 * 24 * 60 * 60_000;
const MAX_LIMITS = 50;
const MAX_TEXT_LENGTH = 200;

/**
 * 認証情報を読む場所を表す識別子。リモート(SSH、WSL、Dev Container)のウィンドウは
 * 手元と同じ globalState を使いながら、別の端末の認証情報を読むため、記録を分ける。
 * ホスト名やパスをそのまま残さないよう、ハッシュにする。
 */
export function credentialScope(source: {
  remoteName: string | undefined;
  hostname: string;
  /** WSL は、ホスト名もホームのパスもディストリビューション間で同じことがある。 */
  wslDistro: string | undefined;
  credentialsPath: string;
}): string {
  const parts = [
    source.remoteName ?? '',
    source.hostname,
    source.wslDistro ?? '',
    source.credentialsPath,
  ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

export class SharedUsageStore {
  /** @param scopeOf プロバイダごとの credentialScope。設定でパスが変わるため、毎回求める。 */
  constructor(
    private readonly memento: SharedMemento,
    private readonly scopeOf: (id: ProviderId) => string
  ) {}

  /** 今の認証情報の場所に対応する記録。取得の途中で設定が変わっても、同じ記録へ書く。 */
  slot(id: ProviderId): SharedSlot {
    return new SharedSlot(this.memento, `${KEY_PREFIX}${id}.${this.scopeOf(id)}`);
  }

  /**
   * 長く使われていない記録と、時刻の無い壊れた記録を消す。別の接続先の記録は、時計がこの端末と
   * ずれていることがあるため、未来の時刻というだけでは消さない(読むときのような検証はしない)。
   */
  prune(): void {
    const now = Date.now();
    for (const name of this.memento.keys()) {
      if (!name.startsWith(KEY_PREFIX)) {
        continue;
      }
      if (Math.abs(now - newestTime(this.memento.get(name))) > RETENTION_MS) {
        void save(this.memento, name, undefined);
      }
    }
  }
}

export class SharedSlot {
  constructor(
    private readonly memento: SharedMemento,
    readonly storageKey: string
  ) {}

  /** 形が違う値や未来の時刻は、無いものとして扱う。 */
  read(): SharedRecord {
    return parseRecord(this.memento.get(this.storageKey), Date.now());
  }

  /** 送る直前に「取得中」と知らせる。 */
  claim(at: number): void {
    this.write({ ...this.read(), claimedAt: at });
  }

  /** 共有しない失敗(認証、接続不可など)のとき、自分の印だけを消す。 */
  release(at: number): void {
    const record = this.read();
    if (record.claimedAt === at) {
      this.write({ ...record, claimedAt: undefined });
    }
  }

  /** 成功したら待機も終わる。 */
  succeed(usage: SharedUsage): void {
    this.write({ usage });
  }

  rateLimited(backoff: SharedBackoff): void {
    this.write({ usage: this.read().usage, backoff });
  }

  /** 共有した待機が消えていれば書き直す。それより新しい成功や待機があれば何もしない。 */
  restoreBackoff(backoff: SharedBackoff): void {
    const record = this.read();
    const newest = Math.max(record.usage?.fetchedAt ?? 0, record.backoff?.at ?? 0);
    if (newest < backoff.at) {
      this.rateLimited(backoff);
    }
  }

  private write(record: SharedRecord): void {
    const { usage, backoff, claimedAt } = record;
    void save(this.memento, this.storageKey, {
      // 保存する項目をここで選び、型に無いものが混ざっても書き出さない。
      usage: usage && {
        limits: usage.usage.limits.map(pickLimit),
        startedAt: usage.startedAt,
        fetchedAt: usage.fetchedAt,
      },
      backoff: backoff && { until: backoff.until, failures: backoff.failures, at: backoff.at },
      claimedAt,
    });
  }
}

/** 共有できなくても残量の表示は続けられるため、保存の失敗は無視する。 */
async function save(memento: SharedMemento, name: string, value: unknown): Promise<void> {
  try {
    await memento.update(name, value);
  } catch {
    // 次に取得したときに、また保存を試みる。
  }
}

function pickLimit(l: UsageLimit): UsageLimit {
  return {
    label: l.label,
    shortLabel: l.shortLabel,
    utilization: l.utilization,
    resetsAt: l.resetsAt,
    primary: l.primary,
    active: l.active,
    scopeName: l.scopeName,
  };
}

/** 記録の中で最も新しい時刻。時刻が無ければ 0。 */
function newestTime(value: unknown): number {
  if (!isRecord(value)) {
    return 0;
  }
  const times = [
    isRecord(value.usage) ? value.usage.fetchedAt : undefined,
    isRecord(value.backoff) ? value.backoff.at : undefined,
    value.claimedAt,
  ];
  return Math.max(0, ...times.filter((t): t is number => Number.isFinite(t)));
}

function parseRecord(value: unknown, now: number): SharedRecord {
  if (!isRecord(value)) {
    return {};
  }
  const claimedAt = value.claimedAt;
  return {
    usage: parseUsage(value.usage, now),
    backoff: parseBackoff(value.backoff, now),
    claimedAt: isPast(claimedAt, now) && now - claimedAt < CLAIM_TTL_MS ? claimedAt : undefined,
  };
}

function parseUsage(value: unknown, now: number): SharedUsage | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { startedAt, fetchedAt, limits } = value;
  if (!isPast(fetchedAt, now) || !isPast(startedAt, fetchedAt)) {
    return undefined;
  }
  if (!Array.isArray(limits) || limits.length > MAX_LIMITS || !limits.every(isLimit)) {
    return undefined;
  }
  return { usage: { limits: limits.map(pickLimit) }, startedAt, fetchedAt };
}

function parseBackoff(value: unknown, now: number): SharedBackoff | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { until, failures, at } = value;
  if (
    !isPast(at, now) ||
    typeof until !== 'number' ||
    !(until > at && until - at <= MAX_BACKOFF_MS) ||
    now - until > BACKOFF_MEMORY_MS ||
    typeof failures !== 'number' ||
    !Number.isInteger(failures) ||
    failures < 1
  ) {
    return undefined;
  }
  return { until, failures, at };
}

function isLimit(value: unknown): value is UsageLimit {
  return (
    isRecord(value) &&
    isText(value.label) &&
    isText(value.shortLabel) &&
    (value.scopeName === undefined || isText(value.scopeName)) &&
    typeof value.utilization === 'number' &&
    value.utilization >= 0 &&
    value.utilization <= 100 &&
    (value.resetsAt === null || isText(value.resetsAt)) &&
    typeof value.primary === 'boolean' &&
    typeof value.active === 'boolean'
  );
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
}

/** 0 より大きく、limit を超えない時刻か(NaN は false になる)。 */
function isPast(value: unknown, limit: number): value is number {
  return typeof value === 'number' && value > 0 && value <= limit;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
