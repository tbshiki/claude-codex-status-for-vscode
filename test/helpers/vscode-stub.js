'use strict';
// テスト用の 'vscode' モジュールの代役。out/ のコードを require する前に読み込むこと。
// 拡張機能ホストを起動せずに、表示文字列や取得のタイミングを Node だけで確かめるために使う。
const Module = require('node:module');
const jaBundle = require('../../l10n/bundle.l10n.ja.json');

/** 表示言語。'ja' のときだけ訳を引く(ほかの言語では、VSCode と同じく英語の原文を使う)。 */
let language = 'en';

/**
 * vscode.l10n.t の代役。訳のキーの作り方(comment があれば「原文/comment」)と、
 * {0} や {name} の埋め込み方を VSCode に合わせる。
 */
function translate(first, ...rest) {
  const { message, comment, args } =
    typeof first === 'string'
      ? { message: first, args: typeof rest[0] === 'object' ? rest[0] : rest }
      : first;
  const key = comment?.length ? `${message}/${[comment].flat().join('')}` : message;
  const text = language === 'ja' ? jaBundle[key] : message;
  if (text === undefined) {
    throw new Error(`l10n/bundle.l10n.ja.json に訳がありません: ${key}`);
  }
  return text.replace(/\{([^}]+)\}/g, (match, name) => String((args ?? {})[name] ?? match));
}

/** 設定値(claudeCodexStatus.* のキーから値)。テストごとに書き換える。 */
const config = {};
/** 作られたステータスバー項目(破棄済みも含む)。 */
const items = [];

class MarkdownString {
  constructor() {
    this.value = '';
  }
  appendMarkdown(text) {
    this.value += text;
    return this;
  }
  appendText(text) {
    this.value += text;
    return this;
  }
}

const vscode = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  ConfigurationTarget: { Global: 1 },
  ThemeColor: class {
    constructor(id) {
      this.id = id;
    }
  },
  MarkdownString,
  l10n: { t: translate },
  window: {
    createStatusBarItem(id, alignment, priority) {
      const item = {
        id,
        alignment,
        priority,
        text: '',
        tooltip: undefined,
        visible: false,
        disposed: false,
        show() {
          this.visible = true;
        },
        hide() {
          this.visible = false;
        },
        dispose() {
          this.disposed = true;
          this.visible = false;
        },
      };
      items.push(item);
      return item;
    },
    setStatusBarMessage() {},
    showWarningMessage() {},
  },
  workspace: {
    getConfiguration: () => ({
      get: (key, fallback) => (key in config ? config[key] : fallback),
      update: async () => {},
    }),
  },
};

const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request === 'vscode' ? vscode : originalLoad.call(this, request, ...rest);
};

/** 表示言語を切り替える。 */
function setLanguage(value) {
  language = value;
}

/** 設定と項目の記録を空にし、表示言語を英語に戻す。 */
function reset() {
  language = 'en';
  for (const key of Object.keys(config)) {
    delete config[key];
  }
  items.length = 0;
}

/** 破棄されていない項目を、id の末尾(claude / codex / paused)で引く。 */
function liveItem(name) {
  return items.find((i) => !i.disposed && i.id === `claudeCodexStatus.${name}`);
}

/** 同じ id の項目を作られた順に返す(複数のウィンドウを模して manager を並べるとき用)。 */
function liveItems(name) {
  return items.filter((i) => !i.disposed && i.id === `claudeCodexStatus.${name}`);
}

module.exports = { config, items, reset, setLanguage, liveItem, liveItems };
