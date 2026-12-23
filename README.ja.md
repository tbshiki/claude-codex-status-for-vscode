<img src="icon.png" alt="" width="96">

# Claude & Codex Status for VSCode

[English](README.md) | 日本語

Claude Code と OpenAI Codex CLI のレートリミット残量を、VSCode のステータスバーに常時表示する拡張機能です。エディターを離れずに残量を確認できます。

```text
Claude 5h : 62%  7d : 81%    Codex 5h : 90%  7d : 57%
```

- **2 つのサービスを並べて表示:** Claude と Codex の 5 時間枠と週枠を、残量または使用率で表示します。
- **ホバーで詳細:** すべての枠とリセット時刻を表示します。更新、残量と使用率の切り替え、監視の停止もここからできます。
- **残量の警告:** 残量が 30% を下回ると黄色、10% を下回ると赤の文字になります。
- **わかりやすいエラー:** 取得できないときは、原因と対処方法を表示します。
- **API への負荷を抑える:** 取得した値をウィンドウ間で共有し、ウィンドウごとの取得を避けます。
- **英語と日本語:** VSCode の表示言語に合わせます。

> 取得に使うエンドポイントと応答の形式は非公式です。変更されて、いつでも動作しなくなる可能性があります。

## インストール

Marketplace には公開していません。

1. [GitHub Releases](https://github.com/tbshiki/claude-codex-status-for-vscode/releases/latest) から最新の `.vsix` をダウンロードします。
2. VSCode の拡張機能ビューの「…」メニューで「VSIX からのインストール…」を選び、ダウンロードしたファイルを指定します。

## 動作環境と制限

- **Windows の VSCode でのみ動作を確認しています。** macOS と Linux では動作しない可能性があります。
- Claude Code（`claude login`）または Codex CLI（`codex login`）に **OAuth でログイン済み**であることが必要です。`ANTHROPIC_API_KEY` などの API キーでは、Claude の残量を表示できません。
- 認証情報は `~/.claude/.credentials.json` と `~/.codex/auth.json` から読み取ります。別の場所にある場合は、設定 `claudeCodexStatus.claude.credentialsPath` / `claudeCodexStatus.codex.authPath` で指定してください。macOS の Claude Code は Keychain に保存するため、Claude は「未ログイン」と表示される可能性が高いです。
- 既定では 5 分ごとに取得するため、実際の使用量と差が出ることがあります。ステータスバーの項目をクリックすると更新できます。別のアカウントにログインし直したときは、特に更新してください。
- 手元とリモート（SSH、WSL など）のウィンドウの間や、VSCode のプロファイルが違うウィンドウの間では、値を共有しません。

## 設定

VSCode の設定画面で `claudeCodexStatus` を検索すると、すべての設定と説明が出ます。主な設定は次のとおりです（先頭の `claudeCodexStatus.` は省いています）。

| 設定 | 既定値 | 説明 |
|---|---|---|
| `displayMode` | `remaining` | 残量（`remaining`）と使用率（`used`）のどちらを表示するか |
| `style` | `minimal` | `minimal`、`verbose`（リセットまでの時間も表示）、`orca`（Orca のステータスバーに合わせた書式） |
| `statusBarAlignment` | `right` | ステータスバーの右側（`right`）と左側（`left`）のどちらに置くか |
| `pollIntervalSeconds` | `300` | 取得の間隔（秒。60〜86400） |
| `warningRemainingPercent` / `criticalRemainingPercent` | `30` / `10` | 黄色と赤の警告を出す残量（この値を下回ると警告） |
| `statusBarAlertColors` | `true` | 残量が少ないときに文字に色を付ける |
| `providers.claude` / `providers.codex` | `true` | `false` にすると、そのプロバイダを常に非表示にする |

一時的に隠すだけなら、ホバーから監視を停止できます。再開は、もう片方のプロバイダのホバーから行います。両方を停止したときは、⏸ アイコンをクリックしてください。VSCode を再起動しても再開します。

## 取得できないときの表示

ホバーに原因と対処方法を表示します。

| ステータスバー | 原因 | 対処 |
|---|---|---|
| `未ログイン` | 認証情報ファイルか OAuth トークンが無い | `claude login` / `codex login` を実行 |
| `トークン更新待ち` 🔑 | Claude のアクセストークンの期限が切れた | Claude Code を起動。次の取得で表示が戻る |
| `要再ログイン` 🔑 | トークンが API に拒否された | `claude login` / `codex login` を実行 |
| `認証情報エラー` ⚠ | 認証情報ファイルが壊れているか、読み取れない | ファイルの権限を確認するか、ログインし直す |
| `接続不可` ☁ | ネットワークに接続できない | 接続とプロキシ設定を確認 |
| `待機中` 🕐 | リクエストが多すぎる（HTTP 429） | そのまま待つ。自動で再試行する |
| `取得失敗` ⚠ | そのほか（API の変更を含む） | そのまま待つ。取得を続ける |

最後の 3 つでは、直近の値を残したままアイコンだけを添えます（例: `Claude 5h : 62% ☁`）。

## アップデート

GitHub Releases を確認し、新しい版を**公開から 72 時間後**に通知します。万一このリポジトリが乗っ取られて悪意ある版が公開されても、取り下げる時間を確保するためです。通知の「インストール」を選ぶと更新できます。

手動で確認するには、コマンドパレットで「Claude & Codex: アップデートを確認」を実行します。自動の確認が不要なら、設定 `claudeCodexStatus.updateCheck.enabled` を `false` にしてください。

## セキュリティ

拡張機能が読み取る認証情報、その送信先、ダウンロードした `.vsix` の確かめ方は [`SECURITY.ja.md`](SECURITY.ja.md) にまとめています。脆弱性を見つけた場合は、公開の Issue ではなく [非公開の報告](https://github.com/tbshiki/claude-codex-status-for-vscode/security/advisories/new) から知らせてください。

## コントリビューション

[Issue](https://github.com/tbshiki/claude-codex-status-for-vscode/issues) と Pull Request を歓迎します。日本語でも英語でもかまいません。ビルドとテストの方法は [`CONTRIBUTING.md`](CONTRIBUTING.md)（英語）にあります。

## ライセンス

[MIT License](LICENSE)
