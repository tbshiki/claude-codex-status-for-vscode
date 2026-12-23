# Security Policy

English | [日本語](SECURITY.ja.md)

## Reporting a vulnerability

If you find a vulnerability, please do not describe it in a public issue or pull request. Use GitHub's private reporting instead.

- Report here: <https://github.com/tbshiki/claude-codex-status-for-vscode/security/advisories/new>

Please include the affected version (or commit), the steps to reproduce, and the impact you expect. Reports in English or Japanese are both fine. This project is maintained by one person, so response and fix times cannot be promised, but you will hear back in the report once it has been reviewed. Please keep the details private until a fix is released.

## Scope

- This policy covers the latest code on `main` and the latest `.vsix` built from it. Older versions do not receive fixes.
- Vulnerabilities in Claude Code, the Codex CLI, or their APIs are out of scope. Please report them to their providers.

## Credentials the extension handles

The extension reads the credentials that your local Claude Code and Codex CLI saved when you logged in.

| Provider | Default location | Fields used |
|---|---|---|
| Claude | `~/.claude/.credentials.json` | `claudeAiOauth.accessToken`, `claudeAiOauth.expiresAt` |
| Codex | `~/.codex/auth.json` | Access token, account ID |

- The locations can be changed with `claudeCodexStatus.claude.credentialsPath` and `claudeCodexStatus.codex.authPath`. Both have `machine` scope, and in untrusted workspaces only the values in your user settings are used (workspace settings cannot make the extension read a different file).
- The extension never writes to the credentials files and never refreshes tokens.
- Tokens are not saved to VSCode settings, `SecretStorage`, files or anywhere else.

## Information stored on your machine

To avoid fetching the same values repeatedly in several windows, the extension saves the fetched usage in VSCode's `globalState` (in the VSCode user data on your local machine) and shares it between windows. It is not encrypted.

- Only the following is saved for each provider:
  - Limit names (which may include model names), used percentages, reset times, and the type of each limit and whether it is active
  - The times when fetching started and finished, when a rate limit (429) was received and when the wait ends, and the number of consecutive failures
- Tokens, token hashes, account information and error messages are not saved.
- Each record is named with a hash (the first 16 digits of a SHA-256) of the remote type, host name, WSL distribution name and credentials file path. This keeps values from windows connected to different places apart; the original values are not saved. Different remotes for which all of these are the same cannot be told apart and share a record.
- Values fetched in a remote window (SSH, WSL, Dev Container and so on) are also saved on your local machine. Conversely, VSCode passes `globalState` to remote windows as well, so values fetched locally can be read by the extension host running on the remote side (they are not used for display).
- The records are not included in Settings Sync. Records unused for 7 days are deleted at startup.
- The time of the last update check and the version you chose to skip are also saved in `globalState`.

## Network destinations

Tokens are sent only to the two destinations below. Both are unofficial endpoints for fetching usage.

| Provider | Destination | Information sent |
|---|---|---|
| Claude | `https://api.anthropic.com/api/oauth/usage` | Claude access token (`Authorization` header) |
| Codex | `https://chatgpt.com/backend-api/wham/usage` | Codex access token (`Authorization` header), account ID (`ChatGPT-Account-Id` header) |

- Apart from these and the update check below, the extension makes no network requests. It sends no telemetry.
- Redirects are not followed. Even if a response is a redirect, tokens are never sent to another destination.
- The diagnostic command "Show Raw Usage" prints the body of the Claude response in the Output panel. The response contains no tokens, and tokens are never displayed or logged.
- No external packages are used at runtime (`dependencies` in `package.json` is empty). `devDependencies` are used only for building and packaging and are not included in the `.vsix`.

### Update check

The extension checks GitHub Releases to tell you about new versions. No tokens, credentials or information identifying you are sent (as with any connection, GitHub sees your IP address).

| Purpose | Destination | Headers sent |
|---|---|---|
| Checking for the latest version (after startup, every 24 hours, and when you run "Check for Updates") | `https://api.github.com/repos/tbshiki/claude-codex-status-for-vscode/releases/latest` | `User-Agent` (`claude-codex-status/<version>`), `Accept`, `X-GitHub-Api-Version` |
| Downloading the `.vsix` (only when you select "Install" in the notification) | `https://github.com/tbshiki/claude-codex-status-for-vscode/releases/download/...` (redirects to GitHub's download host) | `User-Agent` (`claude-codex-status/<version>`), `Accept` |

- Only a release attachment named exactly `claude-codex-status-<version>.vsix` is used, and it is installed in VSCode only if it matches the SHA-256 reported by the GitHub API. If it does not match, it is not installed. Nothing is downloaded or installed unless you select "Install".
- Checking the SHA-256 protects against corruption or replacement in transit or on the download host. Whether the release itself is genuine depends on this repository and the maintainer's GitHub account being secure.
- A new version is not offered until 72 hours after it is published (a manual check does not let you install it earlier either). If this repository or the maintainer's machine were ever compromised and a malicious version published, this gives time to notice and withdraw it before it spreads.
- The downloaded `.vsix` is placed in a new dedicated folder inside the OS temporary folder each time, and the whole folder is deleted after installation, even if it fails.
- Release notes are not displayed. The notification shows only the version number, after its format has been checked.
- To stop automatic checks, set `claudeCodexStatus.updateCheck.enabled` to `false`.

## How releases are built and how to verify them

- Since v0.2.16, the `.vsix` is built on GitHub Actions (`.github/workflows/release.yml`) when a `v<version>` tag is pushed, and attached to the release with build provenance (signed with Sigstore). Builds from the maintainer's machine are never uploaded.
  - The build job, which runs third-party packages, is given neither write permissions nor the OIDC token used to sign the provenance. It uses no cache and does not run the install scripts of dependencies.
  - No release is created if the tagged commit is not in the history of `main`, or if the tag does not match the version in `package.json`.
- Published releases cannot be changed (immutable releases are enabled), so attachments and tags cannot be replaced after publication.
- You can verify that a downloaded `.vsix` was built by the workflow in this repository with the following command.

  ```sh
  gh attestation verify claude-codex-status-<version>.vsix --repo tbshiki/claude-codex-status-for-vscode
  ```

## If the extension is compromised

Reading your Claude and Codex tokens is part of what this extension does, so if a malicious version were ever distributed, both tokens could be stolen. In May 2026, a malicious version of a legitimate VSCode extension (Nx Console) was published for a short time, and GitHub's own internal repositories were exfiltrated from a machine that had installed it.

- If you installed a suspicious version, uninstall the extension, then log out of Claude Code and the Codex CLI and log in again so that the saved tokens are replaced. Whether this reliably invalidates a stolen token depends on each service, so if you can revoke sessions or tokens in your account settings, do that as well.
- If you notice a suspicious release or behavior, let us know as described in "Reporting a vulnerability" above.
