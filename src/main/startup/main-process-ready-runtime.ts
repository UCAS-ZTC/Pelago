import { pelagoHomeFolder } from '../data-places/data-places-in-force'
import { readBrowserTabLiveRowFields } from '../browser/guest-lifecycle/manager/browser-tab-live-row-fields'
import { ORCA_LAYOUT_OWNER_IS_MAIN } from '../../shared/workspace-layout/layout-owner-switch'
import { app, nativeTheme, shell, webContents } from 'electron'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { initializeSharedCodexServerRollout } from '../codex/app-server/shared-servers/codex-shared-server-rollout'
import {
  readComputerUseEnabled,
  setComputerUseEnabledResolver
} from '../computer/computer-team-policy'
import { isExternalAgentVisibleInPelago } from '../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { AgentBrowserBridge } from '../browser/agent-browser/agent-browser-bridge'
import { setAgentBrowserBridgeRef } from '../ipc/browser/browser'
import { browserManager } from '../browser/guest-lifecycle/manager/browser-manager'
import { browserSessionRegistry } from '../browser/sessions/profiles/browser-session-registry'
import { configureBrowserClientPageAutomationRuntime } from '../browser/client-pages/execution/browser-client-page-automation-runtime'
import {
  readLiveProcessMetricDetails,
  startPreGoneCrashSampling
} from '../crash-reporting/process-exits/process-gone-diagnostics'
import { startPreGoneSystemMemorySampling } from '../crash-reporting/memory/pre-gone-host-memory'
import {
  setMainMemorySpikeCounts,
  setMainMemorySpikeProcessMetrics
} from '../memory/main-memory-spike-capture'
import { registeredPtyCount } from '../memory/pty-registry'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { recordProcessGoneCrash } from './main-window/main-window-lifecycle-flags'
import { isGpuFallbackCrashCandidate } from '../crash-reporting/recovery/gpu-crash-fallback-decision'
import { mainProcessState as state } from './main-process-state'
import { noteGpuProcessGone } from '../diagnostics/gpu-process-activity'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'
import { initializeMainProcessObservers, startUsageBackend } from './main-process-observers'
import { runAfterFirstWindowShown } from './main-window/first-window-deferral'
import { resolveUserHomePath } from '../keybindings/keybinding-file'
import {
  composeDesktopCore,
  type DesktopCoreNative
} from '../core-desktop/desktop-core-composition'
import type { Store } from '../persistence/loading-store/store'
import type { RuntimeDesktopWindowStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'

function liveBrowserGuest(browserPageId: string): Electron.WebContents | null {
  const id = browserManager.getGuestWebContentsId(browserPageId)
  return id === null ? null : (webContents.fromId(id) ?? null)
}

function getDesktopWindowStatus(): RuntimeDesktopWindowStatus {
  const activation = state.desktopActivationGate
  if (!activation) {
    return 'available'
  }
  const value = activation.getState()
  return value === 'ready' ? 'openable' : value
}

function startProcessCrashObservers(): void {
  setMainMemorySpikeCounts(() => ({
    openChats: getStructuredAgentSessionHost()?.reads.openConversationCount() ?? 0,
    workspaces: Object.keys(state.store?.getAllWorktreeMeta() ?? {}).length,
    projects: state.store?.getRepos().length ?? 0,
    bots: state.store?.getBots().length ?? 0,
    terminals: registeredPtyCount()
  }))
  setMainMemorySpikeProcessMetrics(readLiveProcessMetricDetails)
  // Always keep lightweight os.freemem() pressure sampling active for urgent browser OOM discard;
  // gate heavy app.getAppMetrics() child-process enumeration behind diagnostics/E2E.
  if (
    process.env.PELAGO_DIAGNOSTICS === '1' ||
    state.startupDiagnosticsEnabled ||
    Boolean(process.env.ORCA_E2E_USER_DATA_DIR)
  ) {
    startPreGoneCrashSampling()
  } else {
    startPreGoneSystemMemorySampling()
  }
  app.on('child-process-gone', (_event, details) => {
    recordProcessGoneCrash('child', details.type, details.reason, details.exitCode ?? null, {
      name: details.name,
      serviceName: details.serviceName,
      systemErrorCode: details.systemErrorCode,
      type: details.type
    })
    if (details.type === 'GPU' && details.reason !== 'clean-exit') {
      noteGpuProcessGone()
    }
    if (
      isGpuFallbackCrashCandidate({
        platform: process.platform,
        processType: details.type,
        reason: details.reason
      })
    ) {
      const crashedAt = performance.now()
      void state.gpuCrashDiagnostics?.record()
      void import('./gpu-recovery/gpu-lifecycle')
        .then(({ handleGpuChildCrash }) =>
          handleGpuChildCrash(details.reason, details.exitCode ?? null, crashedAt)
        )
        .catch((error: unknown) =>
          console.warn('[gpu] Could not load GPU child crash handler:', error)
        )
    }
  })
}

function startThemeAndSpeech(store: Store, fallbackMs: number): void {
  // Load the dictation model after first paint only when voice dictation is enabled.
  runAfterFirstWindowShown(() => {
    let warmupStarted = false
    const startWarmupOnce = (): void => {
      if (warmupStarted) {
        return
      }
      const voice = store.getSettings().voice
      if (!voice?.enabled || !voice.sttModel) {
        return
      }
      warmupStarted = true
      void import('../speech/speech-model-warmup')
        .then(({ startSpeechModelWarmup }) => {
          app.on('browser-window-focus', startSpeechModelWarmup(store))
        })
        .catch((error: unknown) => {
          warmupStarted = false
          console.warn('[speech] Could not load speech model warmup:', error)
        })
    }
    store.onSettingsChanged((updates) => {
      if ('voice' in updates) {
        startWarmupOnce()
      }
    })
    startWarmupOnce()
  }, fallbackMs)
  runAfterFirstWindowShown(() => {
    let claudeThemeSyncStarted = false
    let claudeThemeSyncChecking = false
    const startClaudeThemeSyncOnce = async (): Promise<void> => {
      if (claudeThemeSyncStarted || claudeThemeSyncChecking) {
        return
      }
      const settings = store.getSettings()
      if (!isExternalAgentVisibleInPelago('claude', settings)) {
        return
      }
      claudeThemeSyncChecking = true
      let needsSync = settings.claudeCodeThemeSync === true
      if (!needsSync) {
        needsSync = await access(join(pelagoHomeFolder(), 'claude-theme-sync.json'))
          .then(() => true)
          .catch(() => false)
      }
      claudeThemeSyncChecking = false
      if (!needsSync || claudeThemeSyncStarted || !isExternalAgentVisibleInPelago('claude', store.getSettings())) {
        return
      }
      claudeThemeSyncStarted = true
      void import('../claude/theme-sync/claude-code-theme-sync-schedule')
        .then(({ startClaudeCodeThemeSync }) => {
          startClaudeCodeThemeSync({
            getSettings: () => store.getSettings(),
            onSettingsChanged: (listener) => store.onSettingsChanged(listener),
            systemPrefersDark: () => nativeTheme.shouldUseDarkColors,
            onSystemThemeChanged: (listener) => nativeTheme.on('updated', listener),
            onAppFocused: (listener) => app.on('browser-window-focus', listener),
            userDataPath: app.getPath('userData')
          })
        })
        .catch((error: unknown) => {
          claudeThemeSyncStarted = false
          console.warn('[claude] Could not load Claude Code theme sync:', error)
        })
    }
    store.onSettingsChanged((updates) => {
      if (
        'claudeCodeThemeSync' in updates ||
        'pelagoEnabledExternalAgents' in updates ||
        'disabledTuiAgents' in updates
      ) {
        void startClaudeThemeSyncOnce()
      }
    })
    void startClaudeThemeSyncOnce()
  }, fallbackMs)
  nativeTheme.themeSource = store.getSettings().theme ?? 'system'
}

function desktopCoreNative(store: Store): DesktopCoreNative {
  return {
    isQuitting: () => state.isQuitting,
    isNativeUpdateInstallUnderWay,
    isServeMode: () => state.isServeMode,
    servedOrcaProfileId: () => state.activeOrcaProfile?.profile.id,
    openExternal: (url) => shell.openExternal(url),
    startObservers: () => initializeMainProcessObservers(store),
    getWorkingAgentCount: () => state.agentAwakeService?.getWorkingAgentCount() ?? 0,
    startUsageBackend,
    getDesktopWindowStatus,
    sendTerminalSideEffects: (batch) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send('pty:sideEffect', batch)
      }
    },
    attachBrowserHost: (runtime) => {
      browserManager.setBrowserGuestStateChangedListener((worktreeId) => {
        runtime.notifyMobileSessionTabsChanged(worktreeId)
      })
      // Main writes the rows of what it owns, so a window page's live fields reach them from here.
      browserManager.setWindowPageRowChangedListener(
        ORCA_LAYOUT_OWNER_IS_MAIN
          ? (worktreeId) => runtime.windowBrowserPageChanged(worktreeId)
          : null
      )
      runtime.setBrowserTabLiveRowReader((tabId, pageId) =>
        readBrowserTabLiveRowFields(browserManager, liveBrowserGuest, tabId, pageId)
      )
      browserManager.setOffscreenTabOpener(async (request) => {
        const { openOffscreenBrowserPageLink } =
          await import('../runtime/browser/commands/offscreen-browser-page-link')
        return openOffscreenBrowserPageLink(
          (params, caller) => runtime.browserTabCreate(params, caller),
          request
        )
      })
      browserManager.setServerPagePopupPresenter((popup) => {
        void runtime.showServerPagePopupToClient(popup).catch((error: unknown) => {
          console.warn('[browser] could not show a page popup to its client:', error)
        })
      })
      browserSessionRegistry.onProfilesChanged = () => runtime.notifyBrowserProfilesChanged()
    },
    createAgentBrowserBridge: async (onTabsChanged) => {
      const { AgentBrowserBridge: Ctor } =
        await import('../browser/agent-browser/agent-browser-bridge')
      const bridge: AgentBrowserBridge = new Ctor(browserManager, { onTabsChanged })
      state.agentBrowserBridge = bridge
      setAgentBrowserBridgeRef(bridge)
      return bridge
    },
    configureBrowserAutomation: (executeRpc) =>
      configureBrowserClientPageAutomationRuntime({
        browserManager,
        getAgentBrowserBridge: () => state.agentBrowserBridge,
        executeRpc
      }),
    afterFirstWindowShown: runAfterFirstWindowShown,
    startThemeAndSpeech: (fallbackMs) => startThemeAndSpeech(store, fallbackMs),
    startCrashObservers: startProcessCrashObservers
  }
}

export async function initializeReadyRuntimeServices(): Promise<void> {
  const store = state.store
  if (!store) {
    throw new Error('Store must be initialized before ready services')
  }
  setComputerUseEnabledResolver(() => readComputerUseEnabled(store.getSettings()))
  let codexRolloutInitialized = false
  const ensureCodexRollout = (): Promise<void> => {
    if (codexRolloutInitialized || !isExternalAgentVisibleInPelago('codex', store.getSettings())) {
      return Promise.resolve()
    }
    codexRolloutInitialized = true
    return initializeSharedCodexServerRollout(
      app.getVersion(),
      store.getSettings().telemetry?.installId ?? null
    )
  }
  const codexRolloutReady = ensureCodexRollout()
  store.onSettingsChanged((updates) => {
    if ('pelagoEnabledExternalAgents' in updates || 'disabledTuiAgents' in updates) {
      void ensureCodexRollout()
    }
  })
  // Renderers fork from zygotes that exist already, so this must land before the first window.
  if (process.platform === 'linux') {
    const { refuseRealtimeSchedulingUnderZeroRtTime } =
      await import('./linux-runtime/linux-realtime-scheduling-guard')
    await refuseRealtimeSchedulingUnderZeroRtTime()
  }
  await codexRolloutReady
  // Core services share one lifetime. A broken disposer must not prevent
  // unrelated stores and watchers from finishing their own cleanup.
  const cleanups: (() => void)[] = []
  app.once('will-quit', () => {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup()
      } catch (error) {
        console.error('[startup] Desktop core shutdown cleanup failed', error)
      }
    }
  })
  await composeDesktopCore(state.core, {
    store,
    paths: {
      userData: app.getPath('userData'),
      home: resolveUserHomePath(app.getPath('home')),
      isPackaged: app.isPackaged
    },
    native: desktopCoreNative(store),
    registerCleanup: (cleanup) => cleanups.push(cleanup)
  })
}
