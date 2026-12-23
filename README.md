# Claude & Codex Status for VSCode

English | [日本語](README.ja.md)

A VSCode extension that always shows your remaining Claude Code and OpenAI Codex CLI rate limits (5-hour and weekly) in the status bar. You can keep an eye on them without leaving your editor for a browser or another command.

- Built with TypeScript and the VSCode Extension API (compiled with `tsc`, packaged with `@vscode/vsce`)
- Detailed specification: [`docs/requirements.md`](docs/requirements.md) (Japanese)

> The endpoints and response formats used to fetch the limits are unofficial and not guaranteed. The extension is designed to fail softly, on the assumption that they may change and stop working at any time.

## Installation

The extension is not published on the Marketplace.

1. Download the latest `.vsix` from [GitHub Releases](https://github.com/tbshiki/claude-codex-status-for-vscode/releases/latest).
2. In the Extensions view of VSCode, open the "…" menu, select "Install from VSIX...", and choose the downloaded file.

To build it yourself, run `npm run package`; the package is written to `dist/`.

## Display language

The extension is shown in Japanese when the display language of VSCode is Japanese, and in English otherwise. There is no setting to choose a language for this extension alone.

## Requirements and limitations

- **It is developed and tested only on VSCode for Windows.** macOS and Linux are untested, so it may not work there.
- You must be **logged in with OAuth** in your local Claude Code / Codex CLI (`claude login` / `codex login`). Credentials are read from `~/.claude/.credentials.json` for Claude and `~/.codex/auth.json` for Codex.
- The Claude endpoint only accepts OAuth logins, so limits cannot be shown when you use an API key such as `ANTHROPIC_API_KEY`.
- On macOS, Claude Code stores credentials in the Keychain, so `.credentials.json` does not exist and Claude will most likely be shown as "Not logged in". If the files are stored elsewhere, set their paths in `claudeCodexStatus.claude.credentialsPath` / `claudeCodexStatus.codex.authPath`.
- The values are fetched at a fixed interval (300 seconds by default, set with `claudeCodexStatus.pollIntervalSeconds`), so they can lag behind your actual usage. To refresh manually, click the status bar item or run the "Refresh Now" command.
- When several windows are open, they share the fetched values and any rate limit (429) wait, so scheduled fetches happen roughly once per interval in total. Values fetched by another window appear within a minute. Nothing is shared between windows connected to different places (local and remote, such as SSH or WSL) or using different VSCode profiles. (Different remotes with the same host name and credentials path cannot be told apart and may show each other's values.) Right after you log in with a different account, values from the previous account may remain, so refresh manually.

## Update notifications

Since v0.2.15, the extension notifies you when a new version is published on GitHub Releases, with no action needed. (If you use an older version, reinstall it manually once.) Because it is not a Marketplace extension, the "Update" button in the Extensions view does not appear.

- It checks the latest release after startup and every 24 hours. Even with several windows open, there is normally one check per 24 hours (checks can overlap when windows start at the same time).
- For safety, a new version is announced only **72 hours after it is published** (since v0.2.16). If this repository were ever compromised and a malicious version published, this gives time to withdraw it before it spreads.
- When you select "Install" in the notification, the `.vsix` is downloaded and installed only if it matches the SHA-256 reported by GitHub. Select "Reload" afterwards to activate it.
- If you select "Skip This Version", you are not notified again until the next version.
- To check manually, right-click this extension (or use its gear icon) in the Extensions view and select "Check for Updates". "Claude & Codex: Check for Updates" in the Command Palette (`Ctrl+Shift+P`) does the same.
- To turn off automatic checks, set `claudeCodexStatus.updateCheck.enabled` to `false`. See [`SECURITY.md`](SECURITY.md) for where requests are sent and what they contain.
- Since v0.2.16, the `.vsix` is built on GitHub Actions with build provenance. If you download it manually, you can verify that it was built from the public source in this repository with `gh attestation verify claude-codex-status-<version>.vsix --repo tbshiki/claude-codex-status-for-vscode`.

## Development

Node.js 22 or later is required (by `@vscode/vsce` 4, which is used for packaging; CI builds with Node.js 24).

```sh
npm install       # install dependencies (first time only)
npm run compile   # build to out/ with tsc
npm run watch     # rebuild on changes
npm run package   # create the .vsix in dist/ with vsce (keeps only the latest 3)
```

Press `F5` in VS Code to compile and start an extension host with the extension loaded (configured in `.vscode/launch.json`). You can also start it from a terminal with `code --extensionDevelopmentPath="$PWD"`.

Run the tests with `npm test` (it compiles, then runs `test/` with `node:test`). The VSCode API is replaced with a stub, so no extension host is started and nothing is sent to the real APIs.

User-facing text is written in English in the code (`vscode.l10n.t`), with Japanese translations in `l10n/bundle.l10n.ja.json`. The text for `package.json` is in `package.nls.json` (English) and `package.nls.ja.json` (Japanese). `npm test` fails if a translation is missing. Code comments and the documents under `docs/` are in Japanese.

The `overrides` in `package.json` raise the `minimatch` used by `@vscode/vsce` to version 11, which has fixes for known vulnerabilities (such as GHSA-g3hv-75wg-m249). vsce asks for version 10, but we confirmed that the contents of the `.vsix` are the same with 11. The version is set in `minimatch` under `devDependencies` and referenced from `overrides` as `$minimatch` (Dependabot fails to update a version written directly in `overrides`). Once vsce itself uses a fixed version 11 or later, remove `minimatch` from both `overrides` and `devDependencies`.

### Structure

```text
src/
  extension.ts          # activate/deactivate, wiring of commands and setting changes
  statusBar.ts          # status bar display and polling
  sharedUsage.ts        # shares results and 429 waits between windows (globalState)
  providers/
    types.ts            # types and errors shared by the providers
    claude.ts           # fetches Claude usage
    codex.ts            # fetches Codex usage with the local credentials
  update/
    checker.ts          # update check interval, notifications and installation (VSCode API)
    github.ts           # fetches the latest GitHub release and verifies the .vsix
l10n/                   # Japanese translations of runtime text
package.nls*.json       # text for package.json (English and Japanese)
test/                   # node:test tests (the VSCode API is stubbed in helpers/vscode-stub.js)
docs/requirements.md    # specification (Japanese)
```

Both Claude and Codex can be shown (milestone M2). Codex usage is fetched directly from the usage API with the credentials in `~/.codex/auth.json`. Percentages use the same basis for Claude and Codex, and by default show what is remaining (how much you can still use). You can switch between remaining and used at any time with the `claudeCodexStatus.displayMode` setting or the link in the hover. When a limit falls below 30% remaining (by default), the status bar text of that provider turns yellow and ⚠ is added to the limit; below 10%, the text turns red with an error icon. The matching row in the hover uses the same color. (Change the thresholds with `claudeCodexStatus.warningRemainingPercent` / `criticalRemainingPercent`; the colors follow the chart colors of your theme.) Claude and Codex are separate status bar items, so the one that is not running low keeps its color. To turn the colors off, use the link in the hover or the `claudeCodexStatus.statusBarAlertColors` setting. If Codex has no 5-hour limit, its first limit is shown as `Overall`. If the second Codex limit is not 7 days long, its actual length is shown (e.g. `30d`). Hovering over either item shows the details of both providers, with the one you are hovering over first.

### Position and style

- Set `claudeCodexStatus.statusBarAlignment` to `left` to show the items on the left side of the status bar (the default is `right`). Changes apply immediately and keep the values already fetched. On the left, the items are placed to the left of the Git branch by default, just right of the remote indicator (`><`). VSCode always puts the remote indicator first, so nothing can be placed to the left of it. To change the order, set a number in `claudeCodexStatus.statusBarPriority` (higher is further left; for example, use `100` to place the items to the right of the branch on the left side).
- Set `claudeCodexStatus.style` to `orca` to match the format of Orca's status bar (e.g. `Used ▰▰▱▱▱ 33% 2h 17m · 94% 27m · 37% Fable`). Limit names are omitted, and each percentage is followed by the time until it resets (or the model name for per-model limits). The bar at the start represents the first limit (normally the 5-hour one). The heading is `Remaining` or `Used` depending on `displayMode`; set `displayMode` to `used` to get the same numbers as Orca.

### Pausing and resuming

You can pause and resume Claude and Codex separately from the links in the hover. **A paused provider disappears from the status bar.**

- If you paused only one, resume it from the hover of the other, which also lists the paused provider.
- If you paused both, the display collapses to a single pause icon (⏸). Click it to resume both, or hover over it to see the values from when you paused.
- The paused state lasts only while the window is open (monitoring is back on after you restart VSCode). To hide a provider permanently, set `claudeCodexStatus.providers.claude` / `providers.codex` to `false`; in that case no icon is shown either.

### When usage cannot be fetched

If fetching fails, the display depends on the cause, and the hover explains the cause and what to do. Claude and Codex work the same way.

| Status bar | Situation | What to do |
|---|---|---|
| `Not logged in` | The credentials file is missing, or has no OAuth token (for example, when using an API key) | Run `claude login` / `codex login` |
| `Awaiting token refresh` 🔑 | The Claude access token has expired | Start the Claude Code CLI or the official extension. The token is refreshed and the display recovers on the next fetch |
| `Log in again` 🔑 | The API rejected the token (HTTP 401/403: expired or revoked) | Log in again with `claude login` / `codex login` |
| `Credentials error` ⚠ | The credentials file is corrupted, or cannot be read because of its permissions | Check the file permissions, or log in again to recreate the file |
| `Unreachable` ☁ | The network cannot be reached (DNS, connection refused, TLS, timeout) | Check your connection and proxy settings. The display recovers automatically |
| `Waiting` 🕐 | The usage API is rate limiting requests (HTTP 429) | The extension retries automatically when the wait ends (the hover shows the time). "Refresh" retries immediately |
| `Fetch failed` ⚠ | Anything else (HTTP errors, or a response that cannot be parsed, which may mean the API has changed) | The last known values are kept and fetching continues |

`Unreachable`, `Waiting` and `Fetch failed` are treated as temporary: the last known values stay, with only the icon added at the end (e.g. `Claude 5h : 62% ☁`). Credential problems need action from you, so old values are not shown for them.

### Development with AI agents

See [`docs/ai-development.md`](docs/ai-development.md) (Japanese) for how AI agents (Codex / Claude Code) are used in this repository: shared instructions, skills and setup.

## Security

[`SECURITY.md`](SECURITY.md) lists the credentials the extension reads and where tokens are sent. If you find a vulnerability, please send a [private report](https://github.com/tbshiki/claude-codex-status-for-vscode/security/advisories/new) instead of opening a public issue.

## Contributing

Bug reports, suggestions and fixes are welcome as [issues](https://github.com/tbshiki/claude-codex-status-for-vscode/issues) or pull requests, in English or Japanese (for vulnerabilities, see "Security" above).

## License

[MIT License](LICENSE) — free to use, modify and redistribute.
