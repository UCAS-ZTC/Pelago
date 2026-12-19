// Stateful, zero-interruption workspace memory when switching between Company Mode (simple) and Engineering Mode (pro).
import {
  getEffectivePelagoWorkspaceTier,
  setPelagoExperienceMode,
  setPelagoWorkspaceTier,
  type PelagoExperienceMode,
  type PelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { navigateFromRail, returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import {
  isBotOrGroupHomeWorkspace,
  isWorkspaceActiveOnHost,
  openCodeWorkspaceFromRail,
  resolveWorkspaceExecutionHostId
} from '@/components/app-rail/pelago-code-workspace-switch'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { useAppStore } from '@/store/index'
import { setPelagoIdeLeftOpen } from './pelago-ide-layout-store'
import {
  loadPersistedModeWorkspaceMemory,
  savePersistedModeWorkspaceMemory,
  type SavedCompanySurface,
  type SavedEngineeringSurface
} from './pelago-mode-workspace-memory-storage'

let memoryHydrated = false
let lastCompanySurface: SavedCompanySurface | null = null
let lastEngineeringSurface: SavedEngineeringSurface | null = null
let lastCompanyRightSidebarOpen = false
let lastEngineeringRightSidebarOpen = true
let modeSwitchSeq = 0
let pendingTierRestore: PelagoWorkspaceTier | null = null
let settingsExitUnsubscribe: (() => void) | null = null

function ensureMemoryHydrated(): void {
  if (memoryHydrated) {
    return
  }
  memoryHydrated = true
  const loaded = loadPersistedModeWorkspaceMemory()
  lastCompanySurface = loaded.lastCompanySurface
  lastEngineeringSurface = loaded.lastEngineeringSurface
  lastCompanyRightSidebarOpen = loaded.lastCompanyRightSidebarOpen
  lastEngineeringRightSidebarOpen = loaded.lastEngineeringRightSidebarOpen
}

function persistMemory(): void {
  savePersistedModeWorkspaceMemory({
    lastCompanySurface,
    lastEngineeringSurface,
    lastCompanyRightSidebarOpen,
    lastEngineeringRightSidebarOpen
  })
}

function captureCurrentSurfaceForTier(tier: PelagoWorkspaceTier): void {
  ensureMemoryHydrated()
  const state = useAppStore.getState()
  if (state.activeView === 'settings') {
    return
  }
  if (tier === 'simple') {
    lastCompanyRightSidebarOpen = state.rightSidebarOpen
    if (state.activeView === 'ztc-dashboard') {
      lastCompanySurface = { kind: 'dashboard', section: state.ztcDashboardSection }
      persistMemory()
      return
    }
    if (
      state.activeView === 'automations' ||
      state.activeView === 'skills' ||
      state.activeView === 'plugins' ||
      state.activeView === 'mobile'
    ) {
      lastCompanySurface = { kind: 'view', activeView: state.activeView }
      persistMemory()
      return
    }
    if (
      state.activeView === 'terminal' &&
      state.activeWorktreeId &&
      isBotOrGroupHomeWorkspace(state.activeWorktreeId, state.activeWorkspaceExecutionHostId)
    ) {
      lastCompanySurface = {
        kind: 'bot-workspace',
        worktreeId: state.activeWorktreeId,
        hostId: resolveWorkspaceExecutionHostId(
          state.activeWorktreeId,
          state.activeWorkspaceExecutionHostId
        )
      }
    }
    persistMemory()
    return
  }

  lastEngineeringRightSidebarOpen = state.rightSidebarOpen
  if (
    state.activeView === 'tasks' ||
    state.activeView === 'artifacts' ||
    state.activeView === 'plugins' ||
    state.activeView === 'skills'
  ) {
    lastEngineeringSurface = { kind: 'view', activeView: state.activeView }
    persistMemory()
    return
  }
  if (
    state.activeView === 'terminal' &&
    (!state.activeWorktreeId ||
      !isBotOrGroupHomeWorkspace(state.activeWorktreeId, state.activeWorkspaceExecutionHostId))
  ) {
    lastEngineeringSurface = {
      kind: 'code-workspace',
      worktreeId: state.activeWorktreeId,
      hostId: state.activeWorktreeId
        ? resolveWorkspaceExecutionHostId(
            state.activeWorktreeId,
            state.activeWorkspaceExecutionHostId
          )
        : null
    }
  }
  persistMemory()
}

function clearPendingSettingsRestore(): void {
  pendingTierRestore = null
  settingsExitUnsubscribe?.()
  settingsExitUnsubscribe = null
}

function scheduleRestoreAfterSettingsExit(targetTier: PelagoWorkspaceTier, seq: number): void {
  pendingTierRestore = targetTier
  settingsExitUnsubscribe?.()
  settingsExitUnsubscribe = useAppStore.subscribe((next, prev) => {
    if (prev.activeView !== 'settings' || next.activeView === 'settings') {
      return
    }
    const target = pendingTierRestore
    clearPendingSettingsRestore()
    if (!target || seq !== modeSwitchSeq || getEffectivePelagoWorkspaceTier() !== target) {
      return
    }
    if (target === 'pro') {
      restoreEngineeringSurface(seq)
    } else {
      restoreCompanySurface(seq)
    }
  })
}

function restoreEngineeringSurface(seq: number): void {
  const state = useAppStore.getState()
  if (state.activeView === 'settings') {
    scheduleRestoreAfterSettingsExit('pro', seq)
    return
  }
  navigateFromRail(() => {
    if (seq !== modeSwitchSeq || getEffectivePelagoWorkspaceTier() !== 'pro') {
      return
    }
    const cur = useAppStore.getState()
    cur.setRightSidebarOpen(lastEngineeringRightSidebarOpen)
    if (lastEngineeringSurface?.kind === 'view') {
      if (lastEngineeringSurface.activeView === 'tasks') {
        cur.openTaskPage()
      } else if (lastEngineeringSurface.activeView === 'artifacts') {
        cur.openArtifactsPage()
      } else if (lastEngineeringSurface.activeView === 'plugins') {
        cur.openPluginsPage()
      } else {
        cur.openSkillsPage()
      }
      return
    }
    const saved = lastEngineeringSurface
    if (
      saved?.kind === 'code-workspace' &&
      saved.worktreeId &&
      isWorkspaceActiveOnHost(saved.worktreeId, saved.hostId) &&
      !isBotOrGroupHomeWorkspace(saved.worktreeId, saved.hostId)
    ) {
      returnToTerminalView(useAppStore)
      const next = useAppStore.getState()
      next.setSidebarBody('workspaces')
      next.setSidebarOpen(true)
      void activateWorktreeFromSidebar(saved.worktreeId, saved.hostId ?? undefined)
      return
    }
    void openCodeWorkspaceFromRail(useAppStore, {
      ensureOpen: true,
      preferProjectRepo: saved === null
    }).then(() => {
      if (seq !== modeSwitchSeq || getEffectivePelagoWorkspaceTier() !== 'pro') {
        return
      }
      const next = useAppStore.getState()
      next.setSidebarOpen(true)
      if (saved === null) {
        setPelagoIdeLeftOpen(true)
      }
    })
  })
}

function restoreCompanySurface(seq: number): void {
  const state = useAppStore.getState()
  if (state.activeView === 'settings') {
    scheduleRestoreAfterSettingsExit('simple', seq)
    return
  }
  navigateFromRail(() => {
    if (seq !== modeSwitchSeq || getEffectivePelagoWorkspaceTier() !== 'simple') {
      return
    }
    const cur = useAppStore.getState()
    cur.setRightSidebarOpen(lastCompanyRightSidebarOpen)
    const saved = lastCompanySurface
    if (!saved) {
      cur.openZtcDashboardPage('cards')
      return
    }
    if (saved.kind === 'dashboard') {
      cur.openZtcDashboardPage(saved.section)
      return
    }
    if (saved.kind === 'view') {
      if (saved.activeView === 'automations') {
        cur.openAutomationsPage()
      } else if (saved.activeView === 'skills') {
        cur.openSkillsPage()
      } else if (saved.activeView === 'plugins') {
        cur.openPluginsPage()
      } else {
        cur.openMobilePage()
      }
      return
    }
    if (isWorkspaceActiveOnHost(saved.worktreeId, saved.hostId)) {
      returnToTerminalView(useAppStore)
      void activateWorktreeFromSidebar(saved.worktreeId, saved.hostId ?? undefined)
      return
    }
    cur.openZtcDashboardPage('cards')
  })
}

/** Switches Company ('simple') <-> Engineering ('pro') while preserving all running tasks and per-mode view memory. */
export function switchPelagoWorkspaceTier(
  nextTier: PelagoWorkspaceTier,
  options?: { exitZen?: boolean; skipRestore?: boolean }
): void {
  const currentTier = getEffectivePelagoWorkspaceTier()
  if (currentTier === nextTier) {
    if (options?.exitZen) {
      setPelagoExperienceMode(nextTier, { syncCodeSidebar: false })
    }
    return
  }
  clearPendingSettingsRestore()
  ensureMemoryHydrated()
  const seq = ++modeSwitchSeq
  captureCurrentSurfaceForTier(currentTier)
  if (options?.exitZen) {
    setPelagoExperienceMode(nextTier)
  } else {
    setPelagoWorkspaceTier(nextTier)
  }
  if (options?.skipRestore) {
    if (nextTier === 'simple') {
      useAppStore.getState().setRightSidebarOpen(lastCompanyRightSidebarOpen)
    }
    return
  }
  if (nextTier === 'pro') {
    restoreEngineeringSurface(seq)
  } else {
    restoreCompanySurface(seq)
  }
}

export function switchPelagoExperienceModeWithContinuity(nextMode: PelagoExperienceMode): void {
  if (nextMode === 'zen') {
    setPelagoExperienceMode('zen', { syncCodeSidebar: false })
    return
  }
  switchPelagoWorkspaceTier(nextMode, { exitZen: true })
}
