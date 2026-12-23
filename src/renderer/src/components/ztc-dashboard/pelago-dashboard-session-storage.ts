// SessionStorage helpers for Pelago Briefing filters, Ask Chief draft, and per-section scroll positions.

export type AskChiefDraftMode = 'chat' | 'dispatch'

/** Derives a concise executive title from a free-form Ask Chief directive without chopping mid-word. */
export function deriveAskChiefDirectiveTitle(trimmed: string): string {
  const firstLine = (trimmed.split(/\r?\n/, 1)[0] ?? '').trim()
  const chars = Array.from(firstLine)
  if (chars.length <= 54) {
    return firstLine
  }
  const clauseMatch = /^([^：:。；;（(]{8,54})(?=[：:。；;（(])/u.exec(firstLine)
  if (clauseMatch?.[1]?.trim()) {
    return clauseMatch[1].trim()
  }
  const rawSlice = chars.slice(0, 53).join('').trimEnd()
  const cleanWordSlice = /[A-Za-z0-9]$/.test(rawSlice)
    ? rawSlice.replace(/\s+[A-Za-z0-9_-]{1,12}$/, '').trimEnd() || rawSlice
    : rawSlice
  return `${cleanWordSlice}…`
}

export type PersistedDashboardFilters = {
  ownerFilter: string
  tagFilter: string | null
  search: string
  showOverview: boolean
}

const ASK_CHIEF_DRAFT_STORAGE_KEY = 'pelago.askChiefDraft.v1'
const DASHBOARD_FILTERS_STORAGE_KEY = 'pelago.dashboardFilters.v1'
const DASHBOARD_SCROLL_KEY_PREFIX = 'pelago.dashboardScrollTop.v1:'
const STARTER_STRIP_DISMISSED_KEY_PREFIX = 'pelago.starterStripDismissed.v1:'
const sectionScrollTopCache = new Map<string, number>()

export function readStarterStripDismissed(hostId: string): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    return window.sessionStorage.getItem(`${STARTER_STRIP_DISMISSED_KEY_PREFIX}${hostId}`) === '1'
  } catch {
    return false
  }
}

export function writeStarterStripDismissed(hostId: string, dismissed: boolean): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    const key = `${STARTER_STRIP_DISMISSED_KEY_PREFIX}${hostId}`
    if (dismissed) {
      window.sessionStorage.setItem(key, '1')
    } else {
      window.sessionStorage.removeItem(key)
    }
  } catch {
    // Ignore sessionStorage errors.
  }
}

export const DEFAULT_DASHBOARD_FILTERS: PersistedDashboardFilters = {
  ownerFilter: 'all',
  tagFilter: null,
  search: '',
  showOverview: false
}

export function readAskChiefDraft(hostKey: string): { prompt: string; mode: AskChiefDraftMode } {
  if (typeof window === 'undefined') {
    return { prompt: '', mode: 'dispatch' }
  }
  try {
    const raw = window.sessionStorage.getItem(ASK_CHIEF_DRAFT_STORAGE_KEY)
    if (!raw) {
      return { prompt: '', mode: 'dispatch' }
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return { prompt: '', mode: 'dispatch' }
    }
    const entry = (parsed as Record<string, unknown>)[hostKey]
    if (!entry || typeof entry !== 'object') {
      return { prompt: '', mode: 'dispatch' }
    }
    const record = entry as Record<string, unknown>
    return {
      prompt: typeof record.prompt === 'string' ? record.prompt : '',
      mode: record.mode === 'chat' ? 'chat' : 'dispatch'
    }
  } catch {
    return { prompt: '', mode: 'dispatch' }
  }
}

export function writeAskChiefDraft(hostKey: string, prompt: string, mode: AskChiefDraftMode): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    const raw = window.sessionStorage.getItem(ASK_CHIEF_DRAFT_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    const next: Record<string, unknown> =
      parsed && typeof parsed === 'object' ? { ...(parsed as Record<string, unknown>) } : {}
    if (prompt.length === 0 && mode === 'dispatch') {
      delete next[hostKey]
    } else {
      next[hostKey] = { prompt, mode }
    }
    if (Object.keys(next).length === 0) {
      window.sessionStorage.removeItem(ASK_CHIEF_DRAFT_STORAGE_KEY)
    } else {
      window.sessionStorage.setItem(ASK_CHIEF_DRAFT_STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore sessionStorage errors.
  }
}

export function readDashboardFilters(hostId: string): PersistedDashboardFilters {
  if (typeof window === 'undefined') {
    return DEFAULT_DASHBOARD_FILTERS
  }
  try {
    const raw = window.sessionStorage.getItem(DASHBOARD_FILTERS_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_DASHBOARD_FILTERS
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return DEFAULT_DASHBOARD_FILTERS
    }
    const entry = (parsed as Record<string, unknown>)[hostId]
    if (!entry || typeof entry !== 'object') {
      return DEFAULT_DASHBOARD_FILTERS
    }
    const record = entry as Record<string, unknown>
    return {
      ownerFilter: typeof record.ownerFilter === 'string' ? record.ownerFilter : 'all',
      tagFilter: typeof record.tagFilter === 'string' ? record.tagFilter : null,
      search: typeof record.search === 'string' ? record.search : '',
      showOverview: typeof record.showOverview === 'boolean' ? record.showOverview : false
    }
  } catch {
    return DEFAULT_DASHBOARD_FILTERS
  }
}

export function writeDashboardFilters(hostId: string, filters: PersistedDashboardFilters): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    const raw = window.sessionStorage.getItem(DASHBOARD_FILTERS_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    const existing: Record<string, unknown> =
      parsed && typeof parsed === 'object' ? { ...(parsed as Record<string, unknown>) } : {}
    existing[hostId] = filters
    window.sessionStorage.setItem(DASHBOARD_FILTERS_STORAGE_KEY, JSON.stringify(existing))
  } catch {
    // Ignore sessionStorage errors.
  }
}

export function readDashboardSectionScrollTop(key: string): number {
  const cached = sectionScrollTopCache.get(key)
  if (cached !== undefined) {
    return cached
  }
  if (typeof window === 'undefined') {
    return 0
  }
  try {
    const raw = window.sessionStorage.getItem(`${DASHBOARD_SCROLL_KEY_PREFIX}${key}`)
    const val = raw ? Number(raw) : 0
    return Number.isFinite(val) && val > 0 ? val : 0
  } catch {
    return 0
  }
}

export function writeDashboardSectionScrollTop(key: string, scrollTop: number): void {
  const next = Number.isFinite(scrollTop) && scrollTop > 0 ? Math.round(scrollTop) : 0
  sectionScrollTopCache.set(key, next)
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.setItem(`${DASHBOARD_SCROLL_KEY_PREFIX}${key}`, String(next))
  } catch {
    // Ignore sessionStorage errors.
  }
}
