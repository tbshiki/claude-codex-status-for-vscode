# Claude & Codex Status for VSCode

[English](README.md) | 日本語

Claude Code と OpenAI Codex CLI のレートリミット残量（5時間枠・週枠）を VSCode のステータスバーに常時表示する拡張機能です。確認のためにブラウザや別コマンドへ離脱することなく、作業フローを保ったまま残量を把握できます。

- 技術スタック: TypeScript + VSCode Extension API（ビルド `tsc`、パッケージング `@vscode/vsce`）
- 詳細な仕様: [`docs/requirements.md`](docs/requirements.md)

> 取得に使うエンドポイントやログ形式は非公式・非保証です。仕様変更で動作しなくなる前提のフェイルソフト設計を採用します。

## インストール

Marketplace には公開していません。

1. [GitHub Releases](https://github.com/tbshiki/claude-codex-status-for-vscode/releases/latest) から最新の `.vsix` をダウンロードします。
2. VSCode の拡張機能ビューの「…」メニューで「VSIX からのインストール…」を選び、ダウンロードしたファイルを指定します。

自分でビルドする場合は `npm run package` で `dist/` に生成されます。

## 表示言語

VSCode の表示言語が日本語なら日本語で、それ以外なら英語で表示します。この拡張機能だけの言語を選ぶ設定はありません。

この文書では、日本語で表示したときの文言を使います。

## 動作環境と制限

- **開発・動作確認は Windows の VSCode でのみ行っています。** macOS / Linux では未検証のため、動作しない可能性があります。
- ローカルの Claude Code / Codex CLI に **OAuth ログイン済み**（`claude login` / `codex login`）であることが前提です。Claude は `~/.claude/.credentials.json`、Codex は `~/.codex/auth.json` から認証情報を読み取ります。
- Claude 側は OAuth 専用のエンドポイントを使うため、`ANTHROPIC_API_KEY` などの APIキー運用では残量を取得できません。
- macOS の Claude Code は認証情報を Keychain に保存するため `.credentials.json` が存在せず、Claude 側が「未ログイン」と表示される可能性が高いです。ファイルが別の場所にある場合は、設定 `claudeCodexStatus.claude.credentialsPath` / `claudeCodexStatus.codex.authPath` でパスを明示指定できます。
- 表示される残量は一定間隔（既定300秒、設定 `claudeCodexStatus.pollIntervalSeconds` で変更可）で取得した時点の値のため、実際の使用量と時間差がある場合があります。ステータスバーのクリックや「今すぐ更新」コマンドで手動更新できます。
- 複数のウィンドウを開いている場合は、取得した値とレート制限（429）の待機をウィンドウ間で共有し、定期取得を取得間隔あたりおおむね 1 回に抑えます。ほかのウィンドウが取得した値は 1 分以内に反映されます。手元とリモート（SSH、WSL など）のように接続先が違うウィンドウや、VSCode のプロファイルが違うウィンドウとは共有しません（ホスト名と認証情報のパスが同じ別の接続先は区別できず、互いの値が出ることがあります）。別のアカウントにログインし直した直後は前のアカウントの値が残ることがあるので、手動で更新してください。

## アップデートの通知

v0.2.15 から、GitHub Releases に新しいバージョンが公開されると、何も操作しなくても通知が出ます（それより前の版を使っている場合は、一度だけ手動で入れ直してください）。Marketplace の拡張機能ではないため、拡張機能ビューの「更新」ボタンには出ません。

- 起動後と 24 時間ごとに最新のリリースを確認します。複数のウィンドウを開いていても、確認は原則 24 時間に 1 回です（同時に起動したウィンドウでは重なることがあります）。
- 安全のため、新しい版は**公開から 72 時間たってから**通知します（v0.2.16 から）。万一このリポジトリが乗っ取られて悪意ある版が公開されても、取り下げる前に広がらないようにするためです。
- 通知の「インストール」を押すと、`.vsix` をダウンロードし、GitHub が示す SHA-256 と一致した場合だけ導入します。導入後に「再読み込み」で有効になります。
- 「このバージョンをスキップ」を選んだ版は、次の版が出るまで通知しません。
- 手動で確認したいときは、拡張機能ビューでこの拡張機能を右クリック（または歯車）して「アップデートを確認」を選びます。コマンドパレット（`Ctrl+Shift+P`）の「Claude & Codex: アップデートを確認」でも同じです。
- 自動の確認が不要なら、設定 `claudeCodexStatus.updateCheck.enabled` を `false` にしてください。通信先と送る情報は [`SECURITY.ja.md`](SECURITY.ja.md) にあります。
- v0.2.16 以降の `.vsix` は GitHub Actions でビルドし、ビルドの証明（build provenance）を付けています。手動でダウンロードした場合は、`gh attestation verify claude-codex-status-<版>.vsix --repo tbshiki/claude-codex-status-for-vscode` で、このリポジトリの公開中のソースから作られたものかを確かめられます。

## 開発

Node.js 22 以上が必要です（パッケージングに使う `@vscode/vsce` 4 の要件。CI は Node.js 24 でビルドしています）。

```powershell
npm install       # 依存関係の取得(初回のみ)
npm run compile   # tsc で out/ へビルド
npm run watch     # 変更を監視してビルド
npm run package   # vsce で dist/ へ .vsix を生成(直近3件のみ保持)
```

VS Code で `F5`（拡張機能のデバッグ実行）を押すと、コンパイルしてから拡張機能ホストが起動し、ステータスバーに残量が表示されます（設定は `.vscode/launch.json`）。ターミナルから `code --extensionDevelopmentPath="$PWD"` でも起動できます。

テストは `npm test` で実行します（コンパイルしてから `test/` を `node:test` で実行）。VSCode API は代役に差し替えるので、拡張機能ホストは起動せず、実際の API にも送りません。

利用者に見せる文言は、コードには英語で書き（`vscode.l10n.t`）、日本語の訳を `l10n/bundle.l10n.ja.json` に置きます。`package.json` の文言は `package.nls.json`（英語）と `package.nls.ja.json`（日本語）にあります。訳が抜けていると `npm test` が失敗します。

`package.json` の `overrides` で、`@vscode/vsce` が使う `minimatch` を、脆弱性（GHSA-g3hv-75wg-m249 など）の修正版がある 11 系に上げています。vsce は 10 系を指定していますが、11 系でも `.vsix` の中身が変わらないことを確かめています。版は `devDependencies` の `minimatch` に書き、`overrides` からは `$minimatch` で参照します（`overrides` に直接書くと、Dependabot が更新できず失敗するため）。vsce 自身が修正版の 11 系以上を使うようになったら、`overrides` と `devDependencies` の `minimatch` を両方外してください。

### 構成

```text
src/
  extension.ts          # activate/deactivate、コマンド・設定変更の配線
  statusBar.ts          # ステータスバーへの統合表示とポーリング
  sharedUsage.ts        # 取得結果と 429 の待機のウィンドウ間の共有(globalState)
  providers/
    types.ts            # プロバイダ共通の型と例外
    claude.ts           # Claude の残量取得(実装済み)
    codex.ts            # Codex のローカル認証情報から残量を取得
  update/
    checker.ts          # アップデートの確認の間隔、通知、導入(VSCode API)
    github.ts           # GitHub Releases の最新版の取得と .vsix の検証
l10n/                   # 実行時の文言の日本語訳
package.nls*.json       # package.json の文言(英語と日本語)
test/                   # node:test のテスト(VSCode API は helpers/vscode-stub.js で差し替え)
docs/requirements.md    # 要件定義書
```

Claude と Codex の両方を表示できます（マイルストーン M2）。Codex は `~/.codex/auth.json` の認証情報を使い、使用状況 API から直接取得します。パーセントは Claude / Codex 共通の基準で表示され、既定は残量（あと何%使えるか）です。設定 `claudeCodexStatus.displayMode` またはホバー詳細内の切替リンクで、残量表示と使用率表示をいつでも切り替えられます。枠の残量が既定で30%を下回ると該当プロバイダのステータスバー表示が黄色の文字色+該当枠に ⚠、10%を下回ると赤の文字色+エラーアイコンになり、ホバー内の該当行も同じ色で表示されます(しきい値は `claudeCodexStatus.warningRemainingPercent` / `criticalRemainingPercent` で変更可、色はテーマのチャート色に準拠)。ステータスバーの項目は Claude / Codex で独立しているため、逼迫していない側の色は変わりません。色が不要な場合はホバー内のリンクまたは設定 `claudeCodexStatus.statusBarAlertColors` で無効化できます。Codex の5時間枠がない場合は `全体` と表示します。Codex の2つ目の枠が7日でない場合は、実際の長さ（例: `30d`）で表示します。ホバー詳細はどちらの項目でも両プロバイダ分を表示し、ホバーした項目のプロバイダが先頭になります。

### 表示位置と表示スタイル

- 設定 `claudeCodexStatus.statusBarAlignment` を `left` にすると、ステータスバーの左側に表示します（既定は `right`）。変更はすぐに反映され、取得済みの値はそのまま引き継がれます。左側では、既定で Git のブランチ表示より左（リモートの表示 `><` のすぐ右）に置きます。リモートの表示は VS Code が常に先頭へ置くため、それより左には置けません。並び順を変えたい場合は `claudeCodexStatus.statusBarPriority` に数値を指定します（大きいほど左。左側でブランチ表示より右に置くなら `100` など）。
- 設定 `claudeCodexStatus.style` を `orca` にすると、Orca のステータスバーに合わせた書式になります（例: `使用済み ▰▰▱▱▱ 33% 2h 17m · 94% 27m · 37% Fable`）。枠の名前は出さず、パーセントの後ろにリセットまでの時間（モデル別の枠はモデル名）を添えます。先頭のバーは先頭の枠（通常は5時間枠）を表します。先頭の見出しは `displayMode` に応じて `残り` / `使用済み` になります。Orca と数値をそろえるには `displayMode` を `used` にしてください。

### 監視の停止と再開

ホバー詳細内のリンクから Claude / Codex を個別に停止・再開できます。**停止したプロバイダはステータスバーから消えます。**

- 片方だけ停止した場合は、もう片方のホバー詳細に停止中のプロバイダも載っているので、そこから再開できます。
- 両方を停止した場合は、一時停止アイコン（⏸）だけの最小表示に畳まれます。クリックすると両方の監視を再開します。ホバーすれば停止時点の残量も確認できます。
- 停止状態はウィンドウを開いている間だけ保持されます（VSCode を再起動すると監視状態に戻ります）。恒久的に非表示にする場合は設定 `claudeCodexStatus.providers.claude` / `providers.codex` を `false` にしてください。この場合はアイコンも表示されません。

### 取得できないときの表示

取得に失敗した場合は原因ごとに表示を切り分け、ホバーに原因と対処方法を出します。Claude / Codex で同じ基準です。

| ステータスバー | 状況 | 対処 |
|---|---|---|
| `未ログイン` | 認証情報ファイルが無い、または OAuth トークンの項目が無い（APIキー運用など） | `claude login` / `codex login` を実行 |
| `トークン更新待ち` 🔑 | Claude のアクセストークンの有効期限が切れた | Claude Code CLI か公式拡張機能を起動。トークンが自動更新され、次回の取得で戻る |
| `要再ログイン` 🔑 | トークンが API に拒否された（HTTP 401/403 = 失効・剥奪） | `claude login` / `codex login` で再認証 |
| `認証情報エラー` ⚠ | 認証情報ファイルが壊れている、または権限で読めない | ファイルの権限を確認、またはログインし直して再作成 |
| `接続不可` ☁ | ネットワーク到達不能（DNS・接続拒否・TLS・タイムアウト） | 接続やプロキシ設定を確認。復帰すれば自動で戻る |
| `待機中` 🕐 | レート制限（HTTP 429） | 待ち時間が明けた時点で自動で再取得（ホバーに時刻を表示）。「更新」で即時再試行も可 |
| `取得失敗` ⚠ | 上記以外（HTTP エラー、レスポンス解析失敗＝API 仕様変更の疑い） | 直近値を保持して継続 |

`接続不可` `待機中` `取得失敗` は一時的な失敗とみなし、直近の正常値を残したまま末尾にアイコンだけを添えます（例: `Claude 5h : 62% ☁`）。認証系は利用者の操作が必要なため、古い値は表示しません。

### AI エージェントでの開発

このリポジトリでの AI エージェント（Codex / Claude Code）を使った開発体制（共通指示・スキル・セットアップ手順）は [`docs/ai-development.md`](docs/ai-development.md) を参照してください。

## セキュリティ

拡張機能が読み取る認証情報と、トークンを送る通信先の一覧は [`SECURITY.ja.md`](SECURITY.ja.md) にまとめています。脆弱性を見つけた場合は、公開の Issue ではなく [非公開の報告](https://github.com/tbshiki/claude-codex-status-for-vscode/security/advisories/new) から知らせてください。

## コントリビューション

バグ報告・改善要望・修正は [Issue](https://github.com/tbshiki/claude-codex-status-for-vscode/issues) / Pull Request で歓迎します。日本語でも英語でもかまいません（脆弱性は上の「セキュリティ」を参照）。

## ライセンス

[MIT License](LICENSE) — 自由に利用・改変・再配布できます。
