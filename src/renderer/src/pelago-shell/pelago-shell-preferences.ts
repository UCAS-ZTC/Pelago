// Persisted Pelago shell preferences (unified Company Desk), model quota visibility, and What's New state.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { hasAnyEnabledExternalAgents } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { LATEST_PELAGO_RELEASE_VERSION } from '../../../shared/ztc-bots/pelago-latest-release-version'

export type PelagoShellVariant = 'company-desk'

const QUOTA_VISIBLE_KEY = 'pelago.statusBarMode.v1'
const WHATS_NEW_SEEN_KEY = 'pelago.whatsNewSeenVersion.v1'
const COMPANY_SIDEBAR_OPEN_KEY = 'pelago.companySidebarOpen.v1'
const PROJECTS_TREE_OPEN_KEY = 'pelago.projectsTreeOpen.v1'
const EMPLOYEE_DRAWER_OPEN_KEY = 'pelago.employeeDrawerOpen.v1'
export const OPEN_PELAGO_WHATS_NEW_EVENT = 'pelago:open-whats-new'

type Listener = () => void
const listeners = new Set<Listener>()
let storageBound = false

let cachedQuotaVisible: boolean | null = null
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

/** Legacy values: 'hidden' -> off; 'always', 'projects-only', missing, or unknown -> on. */
export function parsePelagoQuotaVisible(raw: string | null): boolean {
  return raw !== 'hidden'
}

function onStorage(event: StorageEvent): void {
  if (
    event.key !== null &&
    event.key !== QUOTA_VISIBLE_KEY &&
    event.key !== WHATS_NEW_SEEN_KEY &&
    event.key !== COMPANY_SIDEBAR_OPEN_KEY &&
    event.key !== PROJECTS_TREE_OPEN_KEY &&
    event.key !== EMPLOYEE_DRAWER_OPEN_KEY
  ) {
    return
  }
  cachedQuotaVisible = parsePelagoQuotaVisible(readStorage(QUOTA_VISIBLE_KEY))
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
      cachedQuotaVisible = null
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

export function getPelagoQuotaVisible(): boolean {
  if (cachedQuotaVisible === null) {
    cachedQuotaVisible = parsePelagoQuotaVisible(readStorage(QUOTA_VISIBLE_KEY))
  }
  return cachedQuotaVisible
}

function syncStoreStatusBarVisible(visible: boolean): void {
  if (typeof window === 'undefined' || typeof window.api?.ui?.set !== 'function') {
    return
  }
  const state = useAppStore.getState?.()
  if (!state || typeof state.setStatusBarVisible !== 'function') {
    return
  }
  if (state.statusBarVisible !== visible) {
    state.setStatusBarVisible(visible)
  }
}

export function setPelagoQuotaVisible(
  visible: boolean,
  options?: { syncStore?: boolean }
): void {
  const changed = getPelagoQuotaVisible() !== visible
  if (changed) {
    cachedQuotaVisible = visible
    writeStorage(QUOTA_VISIBLE_KEY, visible ? 'always' : 'hidden')
    notify()
  }
  if (options?.syncStore !== false) {
    syncStoreStatusBarVisible(visible)
  }
}

export function usePelagoQuotaVisible(): boolean {
  return useSyncExternalStore(subscribe, getPelagoQuotaVisible, () => true)
}

export function resetPelagoQuotaVisibleCacheForTesting(): void {
  cachedQuotaVisible = null
}

/** Determines whether the Pelago status bar / model quota card is enabled in the current session. */
export function shouldRenderPelagoStatusBar(args: {
  storeVisible: boolean
  quotaVisible: boolean
}): boolean {
  return args.storeVisible && args.quotaVisible
}

/**
 * Whether background external quota polling should stay active for the Pelago quota surface.
 * Returns false whenever no external agents are enabled under Plan A or the user hides model quotas.
 */
export function shouldKeepPelagoQuotaPollingActive(args: {
  storeVisible: boolean
  quotaVisible: boolean
  enabledExternalAgents?: readonly TuiAgent[] | null
}): boolean {
  if (!args.storeVisible || !args.quotaVisible) {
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
  const [version, setVersion] = useState<string>(
    () => cachedAppVersion ?? LATEST_PELAGO_RELEASE_VERSION
  )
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
