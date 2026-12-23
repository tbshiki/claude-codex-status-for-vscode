<img src="icon.png" alt="" width="96">

# Claude & Codex Status for VSCode

English | [日本語](README.ja.md)

A VSCode extension that always shows your remaining Claude Code and OpenAI Codex CLI rate limits in the status bar, so you can check them without leaving your editor.

```text
Claude 5h : 62%  7d : 81%    Codex 5h : 90%  7d : 57%
```

- **Both services side by side:** the 5-hour and weekly limits of Claude and Codex, as remaining or used percentages.
- **Details on hover:** every limit with its reset time, and links to refresh, switch the percentages, or pause a provider.
- **Warnings:** the text turns yellow below 30% remaining and red below 10%.
- **Clear errors:** when usage cannot be fetched, you see why and what to do.
- **Light on the API:** windows share the fetched values instead of each fetching their own.
- **English and Japanese:** the extension follows the display language of VSCode.

> The endpoints and response formats used to fetch the limits are unofficial, so they may change and stop working at any time.

## Installation

The extension is not published on the Marketplace.

1. Download the latest `.vsix` from [GitHub Releases](https://github.com/tbshiki/claude-codex-status-for-vscode/releases/latest).
2. In the Extensions view of VSCode, open the "…" menu, select "Install from VSIX...", and choose the downloaded file.

## Requirements and limitations

- **Tested only on VSCode for Windows.** It may not work on macOS or Linux.
- You must be **logged in with OAuth** in Claude Code (`claude login`) or Codex CLI (`codex login`). Claude limits cannot be shown with an API key such as `ANTHROPIC_API_KEY`.
- Credentials are read from `~/.claude/.credentials.json` and `~/.codex/auth.json`. If yours are elsewhere, set `claudeCodexStatus.claude.credentialsPath` / `claudeCodexStatus.codex.authPath`. On macOS, Claude Code keeps them in the Keychain, so Claude will most likely be shown as "Not logged in".
- Values are fetched every 5 minutes by default, so they can lag behind your actual usage. Click the status bar item to refresh, especially after you log in with a different account.
- Values are not shared between local and remote windows (such as SSH or WSL), or between VSCode profiles.

## Settings

Search for `claudeCodexStatus` in the VSCode settings to see all of them with descriptions. These are the main ones, without the `claudeCodexStatus.` prefix:

| Setting | Default | Description |
|---|---|---|
| `displayMode` | `remaining` | Show the `remaining` or `used` percentage |
| `style` | `minimal` | `minimal`, `verbose` (adds the time until reset) or `orca` (matches Orca's status bar) |
| `statusBarAlignment` | `right` | Side of the status bar: `right` or `left` |
| `pollIntervalSeconds` | `300` | How often to fetch usage, in seconds (60 to 86400) |
| `warningRemainingPercent` / `criticalRemainingPercent` | `30` / `10` | Remaining percentages below which the yellow and red warnings appear |
| `statusBarAlertColors` | `true` | Color the status bar text when a limit is running low |
| `providers.claude` / `providers.codex` | `true` | Set to `false` to hide a provider permanently |

To hide a provider only for now, pause it from the hover. Resume it from the hover of the other provider, or click the ⏸ icon if both are paused. Restarting VSCode also resumes it.

## When usage cannot be fetched

The hover explains the cause and what to do.

| Status bar | Cause | What to do |
|---|---|---|
| `Not logged in` | There is no credentials file or OAuth token | Run `claude login` / `codex login` |
| `Awaiting token refresh` 🔑 | The Claude access token has expired | Start Claude Code. The display recovers on the next fetch |
| `Log in again` 🔑 | The API rejected the token | Run `claude login` / `codex login` |
| `Credentials error` ⚠ | The credentials file is corrupted or cannot be read | Check the file permissions, or log in again |
| `Unreachable` ☁ | The network cannot be reached | Check your connection and proxy settings |
| `Waiting` 🕐 | Too many requests (HTTP 429) | Wait; the extension retries automatically |
| `Fetch failed` ⚠ | Anything else, including a change in the API | Wait; the extension keeps trying |

For the last three, the last known values stay and only the icon is added (e.g. `Claude 5h : 62% ☁`).

## Updates

The extension checks GitHub Releases and notifies you of a new version **72 hours after it is published**. The delay leaves time to withdraw a malicious release if this repository were ever compromised. Select "Install" in the notification to update.

To check manually, run "Claude & Codex: Check for Updates" from the Command Palette. To turn off automatic checks, set `claudeCodexStatus.updateCheck.enabled` to `false`.

## Security

[`SECURITY.md`](SECURITY.md) lists the credentials the extension reads, where they are sent, and how to verify a downloaded `.vsix`. If you find a vulnerability, please send a [private report](https://github.com/tbshiki/claude-codex-status-for-vscode/security/advisories/new) instead of opening a public issue.

## Contributing

[Issues](https://github.com/tbshiki/claude-codex-status-for-vscode/issues) and pull requests are welcome in English or Japanese. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for how to build and test the extension.

## License

[MIT License](LICENSE)
