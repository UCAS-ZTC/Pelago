// SessionStorage persistence & validation for Company <-> Engineering mode workspace memory.
import { readDashboardPlace } from '@/store/slices/ui/dashboard-places'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import {
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'

export type SavedCompanySurface =
  | { kind: 'dashboard'; section: ZtcDashboardSection }
  | { kind: 'bot-workspace'; worktreeId: string; hostId: ExecutionHostId | null }
  | { kind: 'view'; activeView: 'automations' | 'skills' | 'plugins' | 'mobile' }

export type SavedEngineeringSurface =
  | { kind: 'code-workspace'; worktreeId: string | null; hostId: ExecutionHostId | null }
  | { kind: 'view'; activeView: 'tasks' | 'artifacts' | 'plugins' | 'skills' }

export type PersistedModeWorkspaceMemory = {
  lastCompanySurface: SavedCompanySurface | null
  lastEngineeringSurface: SavedEngineeringSurface | null
  lastCompanyRightSidebarOpen: boolean
  lastEngineeringRightSidebarOpen: boolean
}

const MODE_MEMORY_STORAGE_KEY = 'pelago.modeWorkspaceMemory.v1'

const VALID_COMPANY_VIEWS = new Set<string>(['automations', 'skills', 'plugins', 'mobile'])
const VALID_ENG_VIEWS = new Set<string>(['tasks', 'artifacts', 'plugins', 'skills'])

function parseHostId(value: unknown): ExecutionHostId | null {
  return typeof value === 'string' ? normalizeExecutionHostId(value) : null
}

function parseCompanySurface(value: unknown): SavedCompanySurface | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const rec = value as Record<string, unknown>
  if (rec.kind === 'dashboard' && typeof rec.section === 'string') {
    // The tab is kept beside it in the navigation state; an unknown section opens the first page.
    return {
      kind: 'dashboard',
      section: readDashboardPlace({ ztcDashboardSection: rec.section }).section
    }
  }
  if (rec.kind === 'bot-workspace' && typeof rec.worktreeId === 'string' && rec.worktreeId) {
    return { kind: 'bot-workspace', worktreeId: rec.worktreeId, hostId: parseHostId(rec.hostId) }
  }
  if (
    rec.kind === 'view' &&
    typeof rec.activeView === 'string' &&
    VALID_COMPANY_VIEWS.has(rec.activeView)
  ) {
    return {
      kind: 'view',
      activeView: rec.activeView as Extract<SavedCompanySurface, { kind: 'view' }>['activeView']
    }
  }
  return null
}

function parseEngineeringSurface(value: unknown): SavedEngineeringSurface | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const rec = value as Record<string, unknown>
  if (rec.kind === 'code-workspace') {
    return {
      kind: 'code-workspace',
      worktreeId: typeof rec.worktreeId === 'string' ? rec.worktreeId : null,
      hostId: parseHostId(rec.hostId)
    }
  }
  if (
    rec.kind === 'view' &&
    typeof rec.activeView === 'string' &&
    VALID_ENG_VIEWS.has(rec.activeView)
  ) {
    return {
      kind: 'view',
      activeView: rec.activeView as Extract<SavedEngineeringSurface, { kind: 'view' }>['activeView']
    }
  }
  return null
}

export function loadPersistedModeWorkspaceMemory(): PersistedModeWorkspaceMemory {
  const defaults: PersistedModeWorkspaceMemory = {
    lastCompanySurface: null,
    lastEngineeringSurface: null,
    lastCompanyRightSidebarOpen: false,
    lastEngineeringRightSidebarOpen: true
  }
  if (typeof window === 'undefined') {
    return defaults
  }
  try {
    const raw = window.sessionStorage.getItem(MODE_MEMORY_STORAGE_KEY)
    if (!raw) {
      return defaults
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return defaults
    }
    const rec = parsed as Record<string, unknown>
    return {
      lastCompanySurface: parseCompanySurface(rec.lastCompanySurface),
      lastEngineeringSurface: parseEngineeringSurface(rec.lastEngineeringSurface),
      lastCompanyRightSidebarOpen:
        typeof rec.lastCompanyRightSidebarOpen === 'boolean'
          ? rec.lastCompanyRightSidebarOpen
          : false,
      lastEngineeringRightSidebarOpen:
        typeof rec.lastEngineeringRightSidebarOpen === 'boolean'
          ? rec.lastEngineeringRightSidebarOpen
          : true
    }
  } catch {
    return defaults
  }
}

export function savePersistedModeWorkspaceMemory(memory: PersistedModeWorkspaceMemory): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.setItem(MODE_MEMORY_STORAGE_KEY, JSON.stringify(memory))
  } catch {
    // Ignore sessionStorage errors.
  }
}
