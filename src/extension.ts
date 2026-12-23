import * as os from 'os';
import * as vscode from 'vscode';
import { StatusBarManager } from './statusBar';
import { ClaudeProvider } from './providers/claude';
import { CodexProvider } from './providers/codex';
import { SharedUsageStore, credentialScope } from './sharedUsage';
import { UpdateChecker } from './update/checker';

let manager: StatusBarManager | undefined;

export function activate(context: vscode.ExtensionContext): void {
  // User-Agent を実バージョンへ追随させる(package.json を正とする)。
  const extensionVersion: string =
    context.extension.packageJSON?.version ?? '0.0.0';
  const claude = new ClaudeProvider();
  const codex = new CodexProvider(extensionVersion);
  // 他のウィンドウと取得結果を共有する。globalState はリモートのウィンドウとも共有されるため、
  // 認証情報を読む場所(この拡張機能が動いている端末とファイルのパス)ごとに分ける。
  const sharedUsage = new SharedUsageStore(context.globalState, (id) =>
    credentialScope({
      remoteName: vscode.env.remoteName,
      hostname: os.hostname(),
      wslDistro: process.env.WSL_DISTRO_NAME,
      credentialsPath: (id === 'claude' ? claude : codex).getCredentialsPath(),
    })
  );
  manager = new StatusBarManager([claude, codex], sharedUsage);
  const status = manager;

  const diagnostics = vscode.window.createOutputChannel('Claude & Codex Status');
  const updates = new UpdateChecker(context, diagnostics);
  let configRestartTimer: NodeJS.Timeout | undefined;

  context.subscriptions.push(
    diagnostics,
    updates,
    vscode.commands.registerCommand('claudeCodexStatus.checkForUpdates', () =>
      updates.checkNow()
    ),
    vscode.commands.registerCommand('claudeCodexStatus.refresh', () =>
      status.refresh(undefined, { manual: true })
    ),
    vscode.commands.registerCommand('claudeCodexStatus.refreshClaude', () =>
      status.refresh('claude', { manual: true })
    ),
    vscode.commands.registerCommand('claudeCodexStatus.refreshCodex', () =>
      status.refresh('codex', { manual: true })
    ),
    vscode.commands.registerCommand('claudeCodexStatus.toggleClaudeMonitoring', () =>
      status.toggleProviderMonitoring('claude')
    ),
    vscode.commands.registerCommand('claudeCodexStatus.toggleCodexMonitoring', () =>
      status.toggleProviderMonitoring('codex')
    ),
    // 全停止時の最小表示(アイコン)のクリック先。コマンドパレットには出さず、
    // ステータスバーからの復帰導線としてのみ使う。
    vscode.commands.registerCommand('claudeCodexStatus.resumeAllMonitoring', () =>
      status.resumeAllMonitoring()
    ),
    vscode.commands.registerCommand('claudeCodexStatus.toggleDisplayMode', () =>
      status.toggleDisplayMode()
    ),
    vscode.commands.registerCommand('claudeCodexStatus.toggleAlertColors', () =>
      status.toggleAlertColors()
    ),
    vscode.commands.registerCommand('claudeCodexStatus.showRawUsage', () =>
      showRawUsage(claude, diagnostics)
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('claudeCodexStatus')) {
        return;
      }
      // 表示位置は項目の作り直しが要る。同じイベントに他の設定の変更が含まれていても
      // 取りこぼさないよう、下の分岐とは独立に見る(食い違いが無ければ何もしない)。
      if (
        e.affectsConfiguration('claudeCodexStatus.statusBarAlignment') ||
        e.affectsConfiguration('claudeCodexStatus.statusBarPriority')
      ) {
        status.syncPlacementFromConfig();
      }
      // 取得動作に影響する設定だけポーリングを再始動する(即時取得を伴うため)。
      // 表示のみの設定(displayMode / style)は API を叩かず再描画で済ませる。
      const needsRestart = [
        'claudeCodexStatus.pollIntervalSeconds',
        'claudeCodexStatus.providers.claude',
        'claudeCodexStatus.providers.codex',
        'claudeCodexStatus.claude.credentialsPath',
        'claudeCodexStatus.codex.authPath',
      ].some((key) => e.affectsConfiguration(key));
      // 1回のイベントに複数の設定の変更が入ることがある(settings.json の保存、設定の同期)。
      // どれかを処理したら残りを飛ばす、という分岐にはせず、該当するものをすべて処理する。
      if (e.affectsConfiguration('claudeCodexStatus.displayMode')) {
        // settings.json の直接編集にも追随できるよう、設定値を正として同期する。
        status.syncDisplayModeFromConfig();
      }
      if (e.affectsConfiguration('claudeCodexStatus.statusBarAlertColors')) {
        status.syncAlertColorsFromConfig();
      }
      if (needsRestart) {
        // 設定編集中はイベントが連続しうるため、少し待ってから1回だけ再始動する
        // (restartPolling は即時取得を伴うので、連打で API を叩かない)。
        if (configRestartTimer) {
          clearTimeout(configRestartTimer);
        }
        configRestartTimer = setTimeout(() => status.restartPolling(), 500);
      }
      // 表示だけの設定(style やしきい値)も含め、手元の状態ですぐ描き直す。
      status.rerender();
    }),
    { dispose: () => configRestartTimer && clearTimeout(configRestartTimer) }
  );

  status.start();
  updates.start();
}

export function deactivate(): void {
  manager?.dispose();
  manager = undefined;
}

/**
 * 使用状況エンドポイントの生レスポンスを Output パネルへ整形表示する診断コマンド。
 * どのウィンドウ(5h/7d/モデル別)やフィールド(トークン残量など)が実際に返るかを
 * 確認するために使う。レスポンス本体にトークンは含まれない。
 */
async function showRawUsage(
  claude: ClaudeProvider,
  channel: vscode.OutputChannel
): Promise<void> {
  channel.clear();
  channel.show(true);
  channel.appendLine(
    `[${new Date().toLocaleString()}] ${vscode.l10n.t('Fetching Claude usage…')}`
  );
  try {
    const raw = await claude.fetchRaw();
    channel.appendLine(vscode.l10n.t('--- /api/oauth/usage response ---'));
    channel.appendLine(JSON.stringify(raw, null, 2));
  } catch (err) {
    channel.appendLine(
      vscode.l10n.t('Fetch failed: {0}', err instanceof Error ? err.message : String(err))
    );
  }
}
