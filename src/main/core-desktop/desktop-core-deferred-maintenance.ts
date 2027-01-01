import type { DesktopCore } from './desktop-core'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { Store } from '../persistence/loading-store/store'
import { isAgentStatusHooksEnabledForAgent } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { isExternalAgentVisibleInPelago } from '../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { registerLazyIpcHandleGroup } from '../ipc/lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../ipc/renderer-requests/main-renderer-sender-trust'
import type { WorkspaceCleanupRunner } from '../workspaces/cleanup/workspace-cleanup-runner'
import { registerWorkspaceCleanupRunnerLoader } from '../workspaces/cleanup/workspace-cleanup-runner-registry'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { wslHostsServing } from '../wsl/host-lifecycle/wsl-host-gate'
import {
  disposePelagoRestartCheck,
  initPelagoRestartCheck,
  schedulePelagoRestartCheck
} from '../bots/pelago-restart-check/pelago-restart-check-host-api'
import {
  disposeArchivedChatTabRetention,
  startArchivedChatTabRetention
} from '../bots/bot-archived-chat-tab-retention-runtime'

const STAR_NAG_IPC_CHANNELS = [
  'star-nag:dismiss',
  'star-nag:later',
  'star-nag:complete',
  'star-nag:disable',
  'star-nag:openWeb',
  'star-nag:starOrca',
  'star-nag:forceShow',
  'star-nag:agentValueMoment',
  'star-nag:showAgentValueMoment',
  'star-nag:onboardingCompleted'
] as const

// Headless serve has no first window; timer fallback must still sweep trash.
export const WORKTREE_TRASH_SWEEP_FALLBACK_MS = 15_000

export function registerDeferredDesktopCoreServices(
  _core: DesktopCore,
  runtime: OrcaRuntimeService,
  store: Store,
  isQuitting: () => boolean,
  providerMaintenanceReady: Promise<void>
): void {
  let cleanupRunnerPromise: Promise<WorkspaceCleanupRunner | null> | null = null
  const ensureCleanupRunner = () =>
    (cleanupRunnerPromise ??= import('../workspaces/cleanup/workspace-cleanup-runner-startup').then(
      ({ startWorkspaceCleanupRunner }) => startWorkspaceCleanupRunner(runtime, store)
    ))
  registerWorkspaceCleanupRunnerLoader(runtime, ensureCleanupRunner)

  // StarNagService is retired in Pelago (StarNagToastHost/StarNagCard were removed): never start
  // background `gh api` subprocesses or emit unhandled `star-nag:show` events, while keeping
  // preload IPC channels safely no-op.
  registerLazyIpcHandleGroup(STAR_NAG_IPC_CHANNELS, async (ipc) => {
    const trustedIpc = createTrustedIpcRegistrar(ipc)
    for (const channel of STAR_NAG_IPC_CHANNELS) {
      if (channel === 'star-nag:starOrca') {
        trustedIpc.handle(channel, 'main-only', () => false)
      } else if (channel === 'star-nag:agentValueMoment') {
        trustedIpc.handle(channel, 'main-only', () => ({ status: 'skipped' as const }))
      } else {
        trustedIpc.handle(channel, 'main-only', () => undefined)
      }
    }
  })

  void providerMaintenanceReady.then(async () => {
    if (isQuitting()) {
      return
    }
    const [{ scheduleStalePluginGitTempSweep }] = await Promise.all([
      import('../plugins/installation/plugin-git-temp-sweep'),
      ensureCleanupRunner().catch((error: unknown) =>
        console.warn('[workspace-cleanup] deferred startup failed:', error)
      )
    ])
    if (!isQuitting()) {
      scheduleStalePluginGitTempSweep()
    }
  })
}

/** Refreshes installed OpenCode/OpenCode 2 status plugins on startup and whenever either is enabled live. */
export function registerOpenCodeStatusPluginRefresh(
  store: Pick<Store, 'getSettings' | 'onSettingsChanged'>
): () => void {
  const isReady = (
    settings: ReturnType<Store['getSettings']>,
    agent: 'opencode' | 'opencode2'
  ): boolean =>
    isExternalAgentVisibleInPelago(agent, settings) &&
    isAgentStatusHooksEnabledForAgent(settings, agent)

  let prevOpenCode = false
  let prevOpenCode2 = false

  const triggerRefresh = (settings: ReturnType<Store['getSettings']>): void => {
    void import('../opencode/status-hooks/opencode-status-plugin-startup-refresh')
      .then(({ refreshInstalledOpenCodeStatusPlugins }) =>
        refreshInstalledOpenCodeStatusPlugins(settings)
      )
      .catch((error) => console.warn('[opencode] Failed to refresh status plugins:', error))
  }

  const sync = (forceInitial: boolean): void => {
    const settings = store.getSettings()
    const nextOpenCode = isReady(settings, 'opencode')
    const nextOpenCode2 = isReady(settings, 'opencode2')
    const newlyEnabled =
      (nextOpenCode && !prevOpenCode) || (nextOpenCode2 && !prevOpenCode2)
    prevOpenCode = nextOpenCode
    prevOpenCode2 = nextOpenCode2
    if (forceInitial || newlyEnabled) {
      if (nextOpenCode || nextOpenCode2) {
        triggerRefresh(settings)
      }
    }
  }

  sync(true)
  return store.onSettingsChanged((updates) => {
    if (
      'pelagoEnabledExternalAgents' in updates ||
      'disabledTuiAgents' in updates ||
      'agentStatusHooksEnabled' in updates
    ) {
      sync(false)
    }
  })
}

export function scheduleDeferredMaintenance(
  runtime: OrcaRuntimeService,
  store: Store,
  deps: {
    paths: { userData: string }
    native: { afterFirstWindowShown(task: () => void, fallbackMs: number): void }
    registerCleanup?: (cleanup: () => void) => void
  },
  releaseProviderMaintenance: () => void
): void {
  const { paths, native } = deps
  const afterFirstWindow = (task: () => void): void =>
    native.afterFirstWindowShown(task, WORKTREE_TRASH_SWEEP_FALLBACK_MS)
  // Stamp startupAt immediately during launch; defer the actual self-check ~15s past first window paint.
  initPelagoRestartCheck(runtime)
  deps.registerCleanup?.(() => disposePelagoRestartCheck(runtime))
  startArchivedChatTabRetention(runtime, { requireWindowDraftCheck: true })
  deps.registerCleanup?.(() => disposeArchivedChatTabRetention(runtime))
  afterFirstWindow(() => {
    schedulePelagoRestartCheck(runtime)
  })
  // Finish recorded deletes and old trash left across crashes; defer disk sweeps so they do not compete with first paint/catalog hydration.
  afterFirstWindow(() => {
    releaseProviderMaintenance()
    void import('../workspaces/removal/worktree-trash')
      .then(async ({ collectWorktreeTrashSweepRoots, sweepStaleWorktreeTrash }) =>
        sweepStaleWorktreeTrash(
          await collectWorktreeTrashSweepRoots(store.getRepos(), store.getSettings(), {
            signal: worktreeRemovalLifetime.signal
          }),
          { signal: worktreeRemovalLifetime.signal }
        )
      )
      .catch((error) => {
        console.warn('[worktrees] Failed to sweep leftover worktree directories:', error)
      })
    worktreeRemovalLifetime.resume(() => runtime.finishInterruptedWorktreeRemovals())
  })
  // Defer noncritical plugin-file refresh past first paint, and re-run live when OpenCode is toggled on.
  afterFirstWindow(() => {
    registerOpenCodeStatusPluginRefresh(store)
  })
  if (process.platform === 'win32') {
    afterFirstWindow(() => {
      void import('../telemetry/wsl-usage-reporter')
        .then(({ WslUsageReporter }) => new WslUsageReporter(store, paths.userData).start())
        .catch((error) => console.warn('[telemetry] Failed to start WSL usage reporter:', error))
    })
  }
  // Suspended permission probes left by older builds hold LaunchServices slots until every app launch hangs.
  if (process.platform === 'darwin') {
    afterFirstWindow(() => {
      void import('../computer/macos-permissions/macos-permission-status-leftover-reap')
        .then(({ reapLeftoverMacOSPermissionStatusHelpers }) =>
          reapLeftoverMacOSPermissionStatusHelpers()
        )
        .catch((error) => console.warn('[permissions] Failed to reap leftover helpers:', error))
    })
  }
  afterFirstWindow(() => {
    void import('../orcad/artifact-slots/orcad-artifact-cache-retention')
      .then(({ pruneDesktopOrcadArtifactCache }) => pruneDesktopOrcadArtifactCache(paths.userData))
      .catch((error) => {
        console.warn('[orcad-artifacts] Failed to bound the slot cache:', error)
      })
  })
  // The startup pass ran before browser sessions and any window existed, so `browser-cookies` paused.
  if (wslHostsServing()) {
    afterFirstWindow(() => {
      void import('../persistence/moving-wsl-projects/desktop-state/wsl-move-desktop-rewrite')
        .then(({ runGatedWslMoveDesktopRewritePass }) =>
          runGatedWslMoveDesktopRewritePass({ userDataPath: paths.userData })
        )
        .catch((error) => console.warn('[wsl-move] Failed to run deferred desktop rewrite:', error))
    })
  }
}
