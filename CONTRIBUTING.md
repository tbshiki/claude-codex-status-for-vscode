# Contributing

Bug reports, suggestions and fixes are welcome as [issues](https://github.com/tbshiki/claude-codex-status-for-vscode/issues) or pull requests, in English or Japanese.

If you find a vulnerability, please do not open a public issue. Send a [private report](https://github.com/tbshiki/claude-codex-status-for-vscode/security/advisories/new) instead (see [`SECURITY.md`](SECURITY.md)).

## Setup

The extension is written in TypeScript with the VSCode Extension API. Node.js 22 or later is required (by `@vscode/vsce` 4, which is used for packaging; CI builds with Node.js 24).

```sh
npm install       # install dependencies (first time only)
npm run compile   # build to out/ with tsc
npm run watch     # rebuild on changes
npm test          # compile, then run the tests
npm run package   # create the .vsix in dist/ with vsce (keeps only the latest 3)
```

Press `F5` in VSCode to compile and start an extension host with the extension loaded (configured in `.vscode/launch.json`). You can also start it from a terminal with `code --extensionDevelopmentPath="$PWD"`.

## Tests

`npm test` runs the files in `test/` with `node:test`. The VSCode API is replaced with a stub, so no extension host is started and nothing is sent to the real APIs. If you add a test file, add it to the `test` script in `package.json`.

Pull requests need the `build` job on GitHub Actions to pass. It compiles, tests and packages the extension.

## Text and languages

- User-facing text is written in English in the code (`vscode.l10n.t`), with Japanese translations in `l10n/bundle.l10n.ja.json`.
- The text for `package.json` is in `package.nls.json` (English) and `package.nls.ja.json` (Japanese).
- `npm test` fails if a translation is missing. If you cannot write Japanese, say so in the pull request and a maintainer will add the translation.
- `README.md` and `README.ja.md`, and `SECURITY.md` and `SECURITY.ja.md`, have the same content. Update both together.
- Code comments and the documents under `docs/` are in Japanese.

## Structure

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
docs/ai-development.md  # how AI agents are used in this repository (Japanese)
```

## The `minimatch` override

The `overrides` in `package.json` raise the `minimatch` used by `@vscode/vsce` to version 11, which has fixes for known vulnerabilities (such as GHSA-g3hv-75wg-m249). vsce asks for version 10, but we confirmed that the contents of the `.vsix` are the same with 11.

The version is set in `minimatch` under `devDependencies` and referenced from `overrides` as `$minimatch`, because Dependabot fails to update a version written directly in `overrides`. Once vsce itself uses a fixed version 11 or later, remove `minimatch` from both.
