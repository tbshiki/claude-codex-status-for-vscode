'use strict';
// 複数ウィンドウでの取得結果の共有のテスト。1つの manager を1つのウィンドウに見立てる。
const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const stub = require('./helpers/vscode-stub.js');
const { StatusBarManager } = require('../out/statusBar.js');
const { SharedUsageStore, credentialScope } = require('../out/sharedUsage.js');
const { NetworkError, NotAuthenticatedError, RateLimitError } = require('../out/providers/types.js');

const START = Date.UTC(2030, 0, 1, 0, 0, 0);
const SECOND = 1000;
const MINUTE = 60_000;
const INTERVAL = 5 * MINUTE;
/** 応答までの時間。0 だと、送った時刻と受け取った時刻の取り違えに気付けない。 */
const LATENCY = 2 * SECOND;
const KEY = 'sharedUsage.v1.claude.here';

let managers = [];

beforeEach(() => {
  stub.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
});

afterEach(() => {
  for (const m of managers) {
    m.dispose();
  }
  managers = [];
  mock.timers.reset();
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** 時計を進める。tick の中で起きたことはすべて tick の終わりの時刻になるため、細かく刻む。 */
const STEP = 100;
async function advance(ms) {
  for (let left = ms; left > 0; left -= STEP) {
    mock.timers.tick(Math.min(STEP, left));
    await flush();
  }
}

/**
 * globalState の代役。VSCode と同じく、ウィンドウごとに写しを持ち、書き込みは全体を上書きし、
 * 他のウィンドウへは遅れて反映する。
 */
function globalStates(delayMs = 300) {
  const copies = [];
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const shared = {
    disk: {},
    /** 写しの古いウィンドウの上書きで、記録が消えた状態にする。 */
    lose(key) {
      delete shared.disk[key];
      copies.forEach((copy) => delete copy.value[key]);
    },
    open() {
      const copy = { value: clone(shared.disk) };
      copies.push(copy);
      return {
        keys: () => Object.keys(copy.value),
        get: (key) => copy.value[key],
        update(key, value) {
          copy.value = clone({ ...copy.value, [key]: value });
          const snapshot = clone(copy.value);
          setTimeout(() => {
            shared.disk = snapshot;
            for (const other of copies) {
              if (other !== copy) {
                other.value = clone(snapshot);
              }
            }
          }, delayMs);
          return Promise.resolve();
        },
      };
    },
  };
  return shared;
}

const limits = (utilization) => [
  { label: '5h', shortLabel: '5h', utilization, resetsAt: null, primary: true, active: true },
];

/** 全ウィンドウが叩く API。何回・いつ・どのウィンドウから呼ばれたかを記録する。 */
function api(id = 'claude') {
  const a = { sent: [], next: [], used: 0, latency: LATENCY };
  a.provider = (window) => ({
    id,
    label: id === 'claude' ? 'Claude' : 'Codex',
    icon: '$(pulse)',
    fetchUsage() {
      a.sent.push({ window, at: Date.now() - START });
      const step = a.next.shift();
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (step) {
            reject(step);
          } else {
            a.used++;
            resolve({ limits: limits(a.used) });
          }
        }, a.latency);
      });
    },
  });
  return a;
}

/** 毎回同じ結果になる乱数(0 以上 1 未満)。 */
function seeded(seed) {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

function open(a, states, name, random = () => 0, scope = () => 'here') {
  const m = new StatusBarManager([a.provider(name)], new SharedUsageStore(states.open(), scope), random);
  managers.push(m);
  m.start();
  return m;
}

const texts = () => stub.liveItems('claude').map((i) => i.text);
const fetchedTimes = () =>
  stub.liveItems('claude').map((i) => /Last fetched (.*?)\n/.exec(i.tooltip.value)?.[1]);
const same = (values) => new Set(values).size === 1;

test('1ウィンドウ: 応答に時間がかかっても、送る時刻がばらついても、取得間隔ごとに取得する', async () => {
  // 遅らせる時間が最大と最小を行き来する、間隔がいちばん縮む並び。
  let n = 0;
  const a = api();
  open(a, globalStates(), 'A', () => (n++ % 2 === 0 ? 0.999 : 0));
  await advance(6 * INTERVAL + 30 * SECOND);
  assert.equal(a.sent.length, 7);
});

for (const seed of [1, 22, 333]) {
  test(`同時に起動した3ウィンドウ: 取得は間隔あたりおおむね1回で、値と時刻がそろう (${seed})`, async () => {
    const a = api();
    const states = globalStates();
    const random = seeded(seed);
    for (const name of ['A', 'B', 'C']) {
      open(a, states, name, random);
    }
    await advance(12 * INTERVAL + 30 * SECOND);
    // 間隔あたり1回なら 13 回。反映の遅れによる重なりを少しだけ許す(共有しなければ 39 回)。
    assert.ok(a.sent.length >= 12 && a.sent.length <= 16, `${a.sent.length} 回`);
    await advance(MINUTE);
    assert.ok(same(texts()), texts().join(' / '));
    assert.ok(same(fetchedTimes()), fetchedTimes().join(' / '));
    assert.ok(fetchedTimes()[0]);
  });
}

test('応答が遅くても、ほかのウィンドウは結果を待ち、重ねて送らない', async () => {
  const a = api();
  a.latency = 9 * SECOND;
  const states = globalStates();
  open(a, states, 'A');
  open(a, states, 'B', () => 0.5);
  open(a, states, 'C', () => 0.9);
  await advance(15 * SECOND);
  assert.equal(a.sent.length, 1);
  assert.ok(texts().every((t) => t === '$(pulse) Claude 5h : 99%'), texts().join(' / '));
});

test('後から開いたウィンドウ: 送らずに共有した値をすぐ出し、その後も重ねて取得しない', async () => {
  const a = api();
  const states = globalStates();
  open(a, states, 'A');
  await advance(100 * SECOND);
  open(a, states, 'B');
  assert.deepEqual(texts(), ['$(pulse) Claude 5h : 99%', '$(pulse) Claude 5h : 99%']);
  await advance(100 * SECOND);
  open(a, states, 'C');
  await advance(6 * INTERVAL);
  assert.ok(a.sent.length <= 7, `${a.sent.length} 回`);
  assert.ok(same(texts()), texts().join(' / '));
});

test('取得していたウィンドウを閉じたら、残りのウィンドウが引き継ぐ', async () => {
  const a = api();
  const states = globalStates();
  const first = open(a, states, 'A');
  await advance(100 * SECOND);
  open(a, states, 'B');
  first.dispose();
  await advance(INTERVAL);
  assert.deepEqual(a.sent.map((s) => s.window), ['A', 'B']);
});

test('取得の途中で閉じたウィンドウの「取得中」は、いつまでも信じない', async () => {
  const a = api();
  const states = globalStates();
  const store = new SharedUsageStore(states.open(), () => 'here');
  store.slot('claude').claim(Date.now());
  await advance(SECOND);
  open(a, states, 'B');
  await advance(15 * SECOND);
  assert.equal(a.sent.length, 0);
  await advance(15 * SECOND);
  assert.equal(a.sent.length, 1);
});

test('手動の更新: 共有した値が新しくてもすぐ送り、結果をほかのウィンドウにも出す', async () => {
  const a = api();
  const states = globalStates();
  open(a, states, 'A');
  const b = open(a, states, 'B', () => 0.5);
  await advance(30 * SECOND);
  assert.equal(a.sent.length, 1);
  void b.refresh('claude', { manual: true });
  assert.equal(a.sent.length, 2);
  await advance(MINUTE + 5 * SECOND);
  assert.deepEqual(texts(), ['$(pulse) Claude 5h : 98%', '$(pulse) Claude 5h : 98%']);
  assert.ok(same(fetchedTimes()));
});

test('手動の更新: 遅らせている定期取得には相乗りせず、すぐ送る', async () => {
  const a = api();
  const m = open(a, globalStates(), 'A', () => 0.999);
  await flush();
  assert.equal(a.sent.length, 0);
  void m.refresh('claude', { manual: true });
  assert.equal(a.sent.length, 1);
  await advance(10 * SECOND);
  assert.equal(a.sent.length, 1);
});

test('手動の更新で時刻がずれたあとも、取得間隔ごとの取得に戻る', async () => {
  const a = api();
  const m = open(a, globalStates(), 'A', seeded(7));
  await advance(100 * SECOND);
  void m.refresh('claude', { manual: true });
  await advance(8 * INTERVAL);
  const gaps = a.sent.slice(2).map((s, i) => (s.at - a.sent[i + 1].at) / SECOND);
  // 直後の1回だけは、1分ごとの見直しまで待つ分が延びる。
  assert.ok(gaps[0] <= 375, gaps.join(' '));
  assert.ok(gaps.slice(1).every((g) => g >= 280 && g <= 320), gaps.join(' '));
});

test('Claude と Codex を同時に共有しても、取得の回数はどちらも間隔あたりおおむね1回', async () => {
  const claude = api('claude');
  const codex = api('codex');
  const states = globalStates();
  const random = seeded(5);
  for (const name of ['A', 'B', 'C']) {
    const store = new SharedUsageStore(states.open(), () => 'here');
    const m = new StatusBarManager([claude.provider(name), codex.provider(name)], store, random);
    managers.push(m);
    m.start();
  }
  await advance(12 * INTERVAL + 30 * SECOND);
  for (const a of [claude, codex]) {
    assert.ok(a.sent.length >= 12 && a.sent.length <= 18, `${a.sent.length} 回`);
  }
});

test('手動の更新のあとも、値が取得間隔より大幅に古くならない', async () => {
  const a = api();
  const m = open(a, globalStates(), 'A');
  await advance(100 * SECOND);
  void m.refresh('claude', { manual: true });
  await advance(INTERVAL + 80 * SECOND);
  assert.equal(a.sent.length, 3);
  assert.ok(a.sent[2].at - a.sent[1].at <= INTERVAL + 80 * SECOND);
});

test('429: ほかのウィンドウも待機が明けるまで送らず、明けたら1つだけが再取得する', async () => {
  const a = api();
  const states = globalStates();
  a.next = [new RateLimitError('429', 10 * MINUTE)];
  open(a, states, 'A');
  open(a, states, 'B', () => 0.5);
  open(a, states, 'C', () => 0.9);
  await advance(MINUTE + 10 * SECOND);
  assert.equal(a.sent.length, 1);
  assert.ok(texts().every((t) => t === '$(pulse) Claude: Waiting $(clock)'), texts().join(' / '));
  await advance(8 * MINUTE + 50 * SECOND);
  assert.equal(a.sent.length, 1);
  await advance(30 * SECOND);
  assert.equal(a.sent.length, 2);
  await advance(MINUTE);
  assert.ok(texts().every((t) => t === '$(pulse) Claude 5h : 99%'), texts().join(' / '));
});

test('429: 続けて失敗した回数を共有し、再取得するウィンドウが替わっても待ち時間を倍にする', async () => {
  const a = api();
  const states = globalStates();
  a.next = [new RateLimitError('429'), new RateLimitError('429')];
  const first = open(a, states, 'A');
  open(a, states, 'B', () => 0.5);
  await advance(10 * SECOND);
  first.dispose();
  // 1回目の待機は60秒、2回目は120秒。
  await advance(100 * SECOND);
  assert.deepEqual(a.sent.map((s) => s.window), ['A', 'B']);
  await advance(60 * SECOND);
  assert.equal(a.sent.length, 2);
  await advance(30 * SECOND);
  assert.equal(a.sent.length, 3);
});

test('429: 共有した待機が上書きで消えても、知っているウィンドウが書き直す', async () => {
  const a = api();
  const states = globalStates();
  a.next = [new RateLimitError('429', 10 * MINUTE)];
  open(a, states, 'A');
  await advance(10 * SECOND);
  states.lose(KEY);
  await advance(MINUTE);
  open(a, states, 'B');
  await advance(5 * MINUTE);
  assert.deepEqual(a.sent.map((s) => s.window), ['A']);
});

test('429: 待機の書き直しで、そのあとの成功や新しい待機を消さない', () => {
  const slot = new SharedUsageStore(globalStates().open(), () => 'here').slot('claude');
  const old = { until: START + 30 * MINUTE, failures: 1, at: START - 2 * MINUTE };
  const newer = { until: START + 40 * MINUTE, failures: 2, at: START - MINUTE };
  slot.rateLimited(newer);
  slot.restoreBackoff(old);
  assert.deepEqual(slot.read().backoff, newer);
  slot.succeed({ usage: { limits: limits(1) }, startedAt: START - MINUTE, fetchedAt: START - MINUTE });
  slot.restoreBackoff(old);
  assert.equal(slot.read().backoff, undefined);
});

test('429: 待機中にスリープなどで時計だけが進んだら、次の見直しで再取得する', async () => {
  const a = api();
  a.next = [new RateLimitError('429', 60 * MINUTE)];
  open(a, globalStates(), 'A');
  await advance(30 * SECOND);
  // 時計だけを2時間進める(タイマーの残り時間は変わらない)。Date は afterEach で元に戻る。
  const mocked = Date.now.bind(Date);
  Date.now = () => mocked() + 120 * MINUTE;
  await advance(MINUTE + 20 * SECOND);
  assert.equal(a.sent.length, 2);
  assert.equal(texts()[0], '$(pulse) Claude 5h : 99%');
});

test('429: 待機中の手動の更新が成功したら、ほかのウィンドウの待機も終わる', async () => {
  const a = api();
  const states = globalStates();
  a.next = [new RateLimitError('429', 30 * MINUTE)];
  const first = open(a, states, 'A');
  open(a, states, 'B', () => 0.5);
  await advance(70 * SECOND);
  assert.match(texts()[1], /Waiting/);
  void first.refresh('claude', { manual: true });
  await advance(70 * SECOND);
  assert.deepEqual(texts(), ['$(pulse) Claude 5h : 99%', '$(pulse) Claude 5h : 99%']);
  await advance(INTERVAL + 30 * SECOND);
  assert.equal(a.sent.length, 3);
});

for (const [name, error, text] of [
  ['接続不可', () => new NetworkError('down'), /Unreachable/],
  ['認証エラー', () => new NotAuthenticatedError('tokenRejected', 'x'), /Log in again/],
]) {
  test(`${name}は共有せず、ウィンドウごとに確かめる`, async () => {
    const a = api();
    const states = globalStates();
    a.next = [error()];
    open(a, states, 'A');
    open(a, states, 'B', () => 0.5);
    await advance(20 * SECOND);
    assert.deepEqual(a.sent.map((s) => s.window), ['A', 'B']);
    assert.match(texts()[0], text);
    assert.equal(texts()[1], '$(pulse) Claude 5h : 99%');
    // B の成功は A の失敗より後なので、A もその値へ戻る。
    await advance(MINUTE);
    assert.equal(texts()[0], '$(pulse) Claude 5h : 99%');
  });
}

test('認証エラーのあと、それより前に共有した値へは戻さない', async () => {
  const a = api();
  const m = open(a, globalStates(), 'A');
  await advance(30 * SECOND);
  a.next = [new NotAuthenticatedError('tokenRejected', 'x')];
  void m.refresh('claude', { manual: true });
  await advance(5 * SECOND);
  assert.match(texts()[0], /Log in again/);
  await advance(2 * MINUTE);
  assert.match(texts()[0], /Log in again/);
  assert.equal(a.sent.length, 2);
  // 監視の再開では、共有した値が新しくても自分で確かめ直す。
  m.toggleProviderMonitoring('claude');
  m.toggleProviderMonitoring('claude');
  assert.equal(a.sent.length, 3);
});

test('失敗が続くときも、取得間隔より短い間隔では送らない', async () => {
  const a = api();
  a.next = Array.from({ length: 20 }, () => new NetworkError('down'));
  open(a, globalStates(), 'A');
  await advance(4 * INTERVAL + 30 * SECOND);
  assert.equal(a.sent.length, 5);
});

test('接続先が違うウィンドウとは共有しない', async () => {
  const a = api();
  const states = globalStates();
  open(a, states, 'local', () => 0, () => 'local');
  open(a, states, 'ssh', () => 0, () => 'ssh');
  await advance(10 * SECOND);
  assert.deepEqual(a.sent.map((s) => s.window), ['local', 'ssh']);

  const base = { remoteName: 'wsl', hostname: 'pc', wslDistro: 'a', credentialsPath: '/home/u/c' };
  const scopes = [
    base,
    { ...base, remoteName: undefined },
    { ...base, hostname: 'other' },
    { ...base, wslDistro: 'b' },
    { ...base, credentialsPath: '/home/v/c' },
  ].map(credentialScope);
  assert.equal(new Set(scopes).size, scopes.length);
  assert.equal(credentialScope({ ...base }), scopes[0]);
  assert.match(scopes[0], /^[0-9a-f]{16}$/);
});

test('認証情報のパスを変えたら、前のパスの値や待機を使わずに取得する', async () => {
  const a = api();
  let scope = 'before';
  a.next = [new RateLimitError('429', 30 * MINUTE)];
  const m = open(a, globalStates(), 'A', () => 0, () => scope);
  await advance(10 * SECOND);
  assert.match(texts()[0], /Waiting/);
  scope = 'after';
  m.restartPolling();
  await advance(10 * SECOND);
  assert.equal(a.sent.length, 2);
  assert.equal(texts()[0], '$(pulse) Claude 5h : 99%');
});

test('取得の途中で認証情報のパスを変えても、前のパスの値を新しいパスの記録に書かない', async () => {
  const a = api();
  const states = globalStates();
  let scope = 'before';
  open(a, states, 'A', () => 0, () => scope);
  await advance(SECOND);
  scope = 'after';
  await advance(5 * SECOND);
  assert.deepEqual(Object.keys(states.disk), ['sharedUsage.v1.claude.before']);
  assert.equal(states.disk['sharedUsage.v1.claude.before'].usage.limits[0].utilization, 1);
});

test('壊れた値や未来の時刻は無視して、今までどおり取得する', async () => {
  const at = START - 10 * SECOND;
  const usage = { limits: limits(50), startedAt: at, fetchedAt: at };
  const withLimit = (patch) => ({ usage: { ...usage, limits: [{ ...limits(50)[0], ...patch }] } });
  const future = START + 24 * 60 * MINUTE;
  const broken = {
    文字列: 'x',
    配列: [],
    null: null,
    枠が配列でない: { usage: { ...usage, limits: {} } },
    使用率が範囲外: withLimit({ utilization: 101 }),
    使用率が文字列: withLimit({ utilization: '50' }),
    名前がない: withLimit({ shortLabel: undefined }),
    名前が長すぎる: withLimit({ shortLabel: 'x'.repeat(1000) }),
    リセット時刻が数値: withLimit({ resetsAt: 1 }),
    取得時刻がない: { usage: { ...usage, fetchedAt: undefined } },
    取得時刻が未来: { usage: { ...usage, fetchedAt: future, startedAt: future } },
    待機が長すぎる: { backoff: { until: START + 1e10, failures: 1, at } },
    待機の開始が未来: { backoff: { until: future + MINUTE, failures: 1, at: future } },
    待機の回数が負: { backoff: { until: START + 30 * MINUTE, failures: -1, at } },
    取得中が未来: { claimedAt: future },
  };
  for (const [name, value] of Object.entries(broken)) {
    const a = api();
    const states = globalStates();
    states.disk = { [KEY]: value };
    const m = open(a, states, 'A');
    await advance(SECOND);
    assert.equal(a.sent.length, 1, name);
    m.dispose();
    await advance(5 * SECOND);
  }

  // 上と同じ形で壊れていなければ、送らずに使う(検証が厳しすぎないことの確認)。
  const a = api();
  const states = globalStates();
  states.disk = { [KEY]: { usage: { ...usage, startedAt: Date.now(), fetchedAt: Date.now() } } };
  open(a, states, 'A');
  await advance(SECOND);
  assert.equal(a.sent.length, 0);
  assert.equal(stub.liveItem('claude').text, '$(pulse) Claude 5h : 50%');
});

test('保存できなくても表示は続ける', async () => {
  const failures = [
    () => Promise.reject(new Error('disk')),
    () => {
      throw new Error('disk');
    },
  ];
  for (const update of failures) {
    const a = api();
    const m = open(a, { open: () => ({ keys: () => [], get: () => undefined, update }) }, 'A');
    await advance(INTERVAL + 30 * SECOND);
    assert.equal(a.sent.length, 2);
    assert.equal(texts()[0], '$(pulse) Claude 5h : 98%');
    m.dispose();
  }
});

test('保存するのは決めた項目だけで、エラーの本文や余分な項目は残さない', async () => {
  const states = globalStates(0);
  const slot = new SharedUsageStore(states.open(), () => 'here').slot('claude');
  const usage = { limits: [{ ...limits(50)[0], secret: 'x' }], secret: 'x' };
  slot.succeed({ usage, startedAt: START, fetchedAt: START, secret: 'x' });
  slot.rateLimited({ until: START + MINUTE, failures: 1, at: START, message: 'x' });
  slot.claim(START);
  await advance(SECOND);
  assert.deepEqual(states.disk, {
    [KEY]: {
      usage: { limits: limits(50), startedAt: START, fetchedAt: START },
      backoff: { until: START + MINUTE, failures: 1, at: START },
      claimedAt: START,
    },
  });
});

test('長く使われていない記録と壊れた記録は、起動時に消す', async () => {
  const day = 24 * 60 * MINUTE;
  const record = (age) => ({
    usage: { limits: limits(50), startedAt: START - age, fetchedAt: START - age },
  });
  const states = globalStates(0);
  states.disk = {
    'updateCheck.lastCheckedAt': 1,
    'sharedUsage.v1.claude.old': record(8 * day),
    'sharedUsage.v1.claude.broken': 'x',
    'sharedUsage.v1.claude.farFuture': record(-8 * day),
    'sharedUsage.v1.claude.recent': record(6 * day),
    // 別の接続先は時計がずれていることがある。少し進んでいるだけの記録は消さない。
    'sharedUsage.v1.claude.fastClock': record(-90 * SECOND),
  };
  open(api(), states, 'A');
  await advance(SECOND);
  assert.deepEqual(Object.keys(states.disk).sort(), [
    'sharedUsage.v1.claude.fastClock',
    KEY,
    'sharedUsage.v1.claude.recent',
    'updateCheck.lastCheckedAt',
  ]);
});
