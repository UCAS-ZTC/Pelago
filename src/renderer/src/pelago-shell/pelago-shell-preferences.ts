// Persisted Pelago shell preferences (unified Company Desk), 3-mode model quota status bar, and What's New state.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { hasAnyEnabledExternalAgents } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { getLatestPelagoReleaseNote } from '../../../shared/ztc-bots/pelago-release-notes'

export type PelagoShellVariant = 'company-desk'
export type PelagoStatusBarMode = 'always' | 'projects-only' | 'hidden'

const STATUS_BAR_MODE_KEY = 'pelago.statusBarMode.v1'
const WHATS_NEW_SEEN_KEY = 'pelago.whatsNewSeenVersion.v1'
const COMPANY_SIDEBAR_OPEN_KEY = 'pelago.companySidebarOpen.v1'
const PROJECTS_TREE_OPEN_KEY = 'pelago.projectsTreeOpen.v1'
const EMPLOYEE_DRAWER_OPEN_KEY = 'pelago.employeeDrawerOpen.v1'
export const OPEN_PELAGO_WHATS_NEW_EVENT = 'pelago:open-whats-new'

type Listener = () => void
const listeners = new Set<Listener>()
let storageBound = false

let cachedStatusBarMode: PelagoStatusBarMode | null = null
let cachedWhatsNewSeen: string | null | undefined
let cachedSidebarOpen: boolean | null = null
let cachedProjectsTreeOpen: boolean | null = null
let cachedEmployeeDrawerOpen: boolean | null = null
let cachedAppVersion: string | null = null

function readStorage(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value)
    }
  } catch {
    // Ignore storage quota or sandbox denials.
  }
}

function notify(): void {
  for (const fn of listeners) {
    fn()
  }
}

function parseStatusBarMode(raw: string | null): PelagoStatusBarMode {
  if (raw === 'projects-only' || raw === 'hidden') {
    return raw
  }
  return 'always'
}

function onStorage(event: StorageEvent): void {
  if (
    event.key !== null &&
    event.key !== STATUS_BAR_MODE_KEY &&
    event.key !== WHATS_NEW_SEEN_KEY &&
    event.key !== COMPANY_SIDEBAR_OPEN_KEY &&
    event.key !== PROJECTS_TREE_OPEN_KEY &&
    event.key !== EMPLOYEE_DRAWER_OPEN_KEY
  ) {
    return
  }
  cachedStatusBarMode = parseStatusBarMode(readStorage(STATUS_BAR_MODE_KEY))
  cachedWhatsNewSeen = readStorage(WHATS_NEW_SEEN_KEY)
  cachedSidebarOpen = readStorage(COMPANY_SIDEBAR_OPEN_KEY) !== '0'
  cachedProjectsTreeOpen = readStorage(PROJECTS_TREE_OPEN_KEY) === '1'
  cachedEmployeeDrawerOpen = readStorage(EMPLOYEE_DRAWER_OPEN_KEY) === '1'
  notify()
}

function subscribe(listener: Listener): () => void {
  if (!storageBound && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
    storageBound = true
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && storageBound && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
      storageBound = false
    }
  }
}

/** Company Desk is Pelago's single unified primary shell. */
export function getPelagoShellVariant(): PelagoShellVariant {
  return 'company-desk'
}

export function setPelagoShellVariant(_next: PelagoShellVariant): void {
  // Classic Rail was retired in v0.1.4; kept as a compatibility no-op.
}

export function usePelagoShellVariant(): PelagoShellVariant {
  return 'company-desk'
}

export function getPelagoStatusBarMode(): PelagoStatusBarMode {
  if (cachedStatusBarMode === null) {
    cachedStatusBarMode = parseStatusBarMode(readStorage(STATUS_BAR_MODE_KEY))
  }
  return cachedStatusBarMode
}

function syncStatusBarVisibilityForMode(mode: PelagoStatusBarMode): void {
  if (typeof window === 'undefined' || typeof window.api?.ui?.set !== 'function') {
    return
  }
  const state = useAppStore.getState?.()
  if (!state || typeof state.setStatusBarVisible !== 'function') {
    return
  }
  if (mode === 'hidden') {
    if (state.statusBarVisible) {
      state.setStatusBarVisible(false)
    }
    return
  }
  if (!state.statusBarVisible) {
    state.setStatusBarVisible(true)
  }
}

export function setPelagoStatusBarMode(next: PelagoStatusBarMode): void {
  const changed = getPelagoStatusBarMode() !== next
  if (changed) {
    cachedStatusBarMode = next
    writeStorage(STATUS_BAR_MODE_KEY, next)
    notify()
  }
  syncStatusBarVisibilityForMode(next)
}

export function usePelagoStatusBarMode(): PelagoStatusBarMode {
  return useSyncExternalStore(subscribe, getPelagoStatusBarMode, () => 'always')
}

/**
 * Determines whether the bottom Pelago status bar renders in the current view.
 * Hiding the bar (or having zero enabled external agents) never forces background external quota scrapers active.
 */
export function shouldRenderPelagoStatusBar(args: {
  storeVisible: boolean
  mode: PelagoStatusBarMode
  activeView: string
  isBotWorkspaceActive: boolean
}): boolean {
  if (!args.storeVisible || args.mode === 'hidden') {
    return false
  }
  if (args.mode === 'always') {
    return true
  }
  return args.activeView === 'terminal' && !args.isBotWorkspaceActive
}

/**
 * Whether background external quota polling should stay active for the Pelago quota bar.
 * Returns false whenever no external agents are enabled under Plan A or the user hides the quota bar.
 */
export function shouldKeepPelagoQuotaPollingActive(args: {
  storeVisible: boolean
  mode: PelagoStatusBarMode
  enabledExternalAgents?: readonly TuiAgent[] | null
}): boolean {
  if (!args.storeVisible || args.mode === 'hidden') {
    return false
  }
  return hasAnyEnabledExternalAgents(args.enabledExternalAgents)
}

export function getPelagoWhatsNewSeenVersion(): string | null {
  if (cachedWhatsNewSeen === undefined) {
    cachedWhatsNewSeen = readStorage(WHATS_NEW_SEEN_KEY)
  }
  return cachedWhatsNewSeen
}

export function markPelagoWhatsNewSeen(version: string): void {
  const normalized = version.trim().replace(/^v/i, '')
  if (!normalized || getPelagoWhatsNewSeenVersion() === normalized) {
    return
  }
  cachedWhatsNewSeen = normalized
  writeStorage(WHATS_NEW_SEEN_KEY, normalized)
  notify()
}

export function usePelagoWhatsNewSeenVersion(): string | null {
  return useSyncExternalStore(subscribe, getPelagoWhatsNewSeenVersion, () => null)
}

export function openPelagoWhatsNewSheet(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_PELAGO_WHATS_NEW_EVENT))
  }
}

export function getPelagoCompanySidebarOpen(): boolean {
  if (cachedSidebarOpen === null) {
    cachedSidebarOpen = readStorage(COMPANY_SIDEBAR_OPEN_KEY) !== '0'
  }
  return cachedSidebarOpen
}

export function setPelagoCompanySidebarOpen(open: boolean): void {
  if (getPelagoCompanySidebarOpen() === open) {
    return
  }
  cachedSidebarOpen = open
  writeStorage(COMPANY_SIDEBAR_OPEN_KEY, open ? '1' : '0')
  notify()
}

export function usePelagoCompanySidebarOpen(): boolean {
  return useSyncExternalStore(subscribe, getPelagoCompanySidebarOpen, () => true)
}

export function getPelagoProjectsTreeOpen(): boolean {
  if (cachedProjectsTreeOpen === null) {
    cachedProjectsTreeOpen = readStorage(PROJECTS_TREE_OPEN_KEY) === '1'
  }
  return cachedProjectsTreeOpen
}

export function setPelagoProjectsTreeOpen(open: boolean): void {
  if (getPelagoProjectsTreeOpen() === open) {
    return
  }
  cachedProjectsTreeOpen = open
  writeStorage(PROJECTS_TREE_OPEN_KEY, open ? '1' : '0')
  notify()
}

export function usePelagoProjectsTreeOpen(): boolean {
  return useSyncExternalStore(subscribe, getPelagoProjectsTreeOpen, () => false)
}

export function getPelagoEmployeeDrawerOpen(): boolean {
  if (cachedEmployeeDrawerOpen === null) {
    cachedEmployeeDrawerOpen = readStorage(EMPLOYEE_DRAWER_OPEN_KEY) === '1'
  }
  return cachedEmployeeDrawerOpen
}

export function setPelagoEmployeeDrawerOpen(open: boolean): void {
  if (getPelagoEmployeeDrawerOpen() === open) {
    return
  }
  cachedEmployeeDrawerOpen = open
  writeStorage(EMPLOYEE_DRAWER_OPEN_KEY, open ? '1' : '0')
  notify()
}

export function usePelagoEmployeeDrawerOpen(): boolean {
  return useSyncExternalStore(subscribe, getPelagoEmployeeDrawerOpen, () => false)
}

export function usePelagoAppVersion(): string {
  const fallback = getLatestPelagoReleaseNote().version
  const [version, setVersion] = useState<string>(() => cachedAppVersion ?? fallback)
  useEffect(() => {
    if (cachedAppVersion) {
      return
    }
    let canceled = false
    void window.api?.updater
      ?.getVersion?.()
      .then((resolved) => {
        const clean = typeof resolved === 'string' ? resolved.trim().replace(/^v/i, '') : ''
        if (!canceled && clean) {
          cachedAppVersion = clean
          setVersion(clean)
        }
      })
      .catch(() => {})
    return () => {
      canceled = true
    }
  }, [])
  return version
}
