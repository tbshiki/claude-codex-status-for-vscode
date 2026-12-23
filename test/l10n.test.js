'use strict';
// 利用者に見せる文言の確認。既定は英語で、日本語の訳を l10n/(実行時の文言)と
// package.nls.ja.json(package.json の文言)に置く。訳の抜けや食い違いをここで見つける。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const JAPANESE = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;
const placeholders = (text) => [...new Set(text.match(/\{[^}]+\}/g) ?? [])].sort();

/** src/ の文字列リテラルと、l10n.t / UpdateError に渡している文言(訳のキー)を集める。 */
function scanSources() {
  const keys = new Set();
  const literals = [];
  const unreadable = [];
  const files = fs
    .readdirSync(path.join(root, 'src'), { recursive: true })
    .filter((name) => name.endsWith('.ts'));
  for (const name of files) {
    const text = fs.readFileSync(path.join(root, 'src', name), 'utf8');
    const source = ts.createSourceFile(name, text, ts.ScriptTarget.ES2020, true);
    const where = (node) =>
      `${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const visit = (node) => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
        literals.push({ text: node.text, where: where(node) });
      }
      const isMessage =
        (ts.isCallExpression(node) && /(^|\.)l10n\.t$/.test(node.expression.getText())) ||
        (ts.isNewExpression(node) && node.expression.getText() === 'UpdateError') ||
        isUpdateErrorSuperCall(node);
      if (isMessage) {
        const key = messageKey(node.arguments[0]);
        if (key !== undefined) {
          keys.add(key);
        } else if (node.arguments[0].getText() !== 'err.template') {
          // err.template は UpdateError に渡した文言なので、そちらで集めている。
          unreadable.push(where(node));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { keys, literals, unreadable };
}

/** UpdateError を継承したクラスが、super(...) で文言を渡しているところ。 */
function isUpdateErrorSuperCall(node) {
  if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.SuperKeyword) {
    return false;
  }
  const owner = ts.findAncestor(node, ts.isClassDeclaration);
  return owner?.heritageClauses?.some((h) => h.types.some((t) => t.getText() === 'UpdateError'));
}

/** 文言の引数から、VSCode が訳を引くときのキーを求める。comment があれば「原文/comment」。 */
function messageKey(arg) {
  if (ts.isStringLiteralLike(arg)) {
    return arg.text;
  }
  if (!ts.isObjectLiteralExpression(arg)) {
    return undefined;
  }
  const props = Object.fromEntries(arg.properties.map((p) => [p.name.getText(), p.initializer]));
  const comment = props.comment.elements.map((e) => e.text).join('');
  return `${props.message.text}/${comment}`;
}

const sources = scanSources();
const bundle = readJson('l10n/bundle.l10n.ja.json');

test('実行時の文言: すべてに日本語の訳があり、使っていない訳が残っていない', () => {
  assert.ok(sources.keys.size > 100, `${sources.keys.size} 件`);
  assert.deepEqual(sources.unreadable, [], '文言は1つの文字列リテラルで渡す');
  assert.deepEqual(
    [...sources.keys].filter((key) => !(key in bundle)),
    [],
    '訳がない'
  );
  assert.deepEqual(
    Object.keys(bundle).filter((key) => !sources.keys.has(key)),
    [],
    '使っていない'
  );
});

test('実行時の文言: 埋め込む値が英語と日本語で同じ', () => {
  for (const [key, text] of Object.entries(bundle)) {
    // 日付だけは、英語が月の名前、日本語が月の数字を使う。
    const expected = placeholders(key).map((p) => (p === '{monthName}' ? '{month}' : p));
    assert.deepEqual(placeholders(text), expected.sort(), key);
  }
});

test('src/ の文字列に日本語を直接書いていない', () => {
  assert.deepEqual(
    sources.literals.filter((l) => JAPANESE.test(l.text)),
    []
  );
});

test('package.json: 文言をすべて package.nls.json に置き、日本語の訳がそろっている', () => {
  const manifest = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  const used = [...manifest.matchAll(/"%([^%"]+)%"/g)].map((m) => m[1]).sort();
  const en = readJson('package.nls.json');
  const ja = readJson('package.nls.ja.json');
  assert.ok(used.length > 0);
  assert.doesNotMatch(manifest, JAPANESE);
  assert.deepEqual(Object.keys(en).sort(), used);
  assert.deepEqual(Object.keys(ja).sort(), used);
  assert.deepEqual(
    Object.values(en).filter((text) => JAPANESE.test(text)),
    []
  );
});
