// Persistence, monogram, unread lookup, and search/filter helpers for PelagoCompanySidebar and its rail.
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../shared/folder-workspaces/folder-workspace-types'
import type { PelagoRosterGroup } from './PelagoSidebarRosterRows'

type BotHomeEntry = Pick<FolderWorkspace, 'id' | 'connectionId' | 'executionHostId'> & {
  isUnread?: boolean
}

export function buildUnreadBotKeyMap(
  bots: readonly Bot[],
  homeWorkspaces: readonly BotHomeEntry[]
): Map<string, boolean> {
  const unreadHomeKeys = new Set<string>()
  for (const entry of homeWorkspaces) {
    if (entry.isUnread) {
      unreadHomeKeys.add(`${getRepoExecutionHostId(entry)}\u0000${entry.id}`)
    }
  }
  const map = new Map<string, boolean>()
  if (unreadHomeKeys.size === 0) {
    return map
  }
  for (const bot of bots) {
    if (bot.folderWorkspaceId && unreadHomeKeys.has(`${bot.hostId}\u0000${bot.folderWorkspaceId}`)) {
      map.set(botRefKey(bot), true)
    }
  }
  return map
}

export const SIDEBAR_COLLAPSED_DEPTS_KEY = 'pelago.sidebarCollapsedDepts.v1'
const SIDEBAR_SCROLL_KEY_PREFIX = 'pelago.sidebarScrollTop.v1:'

export function loadCollapsedSidebarDepts(): Set<string> {
  if (typeof window === 'undefined') {
    return new Set()
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_DEPTS_KEY)
    if (!raw) {
      return new Set()
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return new Set()
    }
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

export function saveCollapsedSidebarDepts(ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_DEPTS_KEY, JSON.stringify([...ids]))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function readSidebarScrollTop(hostId: string, mode: 'expanded' | 'rail'): number {
  if (typeof window === 'undefined') {
    return 0
  }
  try {
    const raw = window.sessionStorage.getItem(`${SIDEBAR_SCROLL_KEY_PREFIX}${hostId}:${mode}`)
    const value = raw ? Number(raw) : 0
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

export function writeSidebarScrollTop(
  hostId: string,
  mode: 'expanded' | 'rail',
  scrollTop: number
): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    const clamped = Number.isFinite(scrollTop) && scrollTop > 0 ? Math.round(scrollTop) : 0
    window.sessionStorage.setItem(`${SIDEBAR_SCROLL_KEY_PREFIX}${hostId}:${mode}`, String(clamped))
  } catch {
    // Ignore sessionStorage errors.
  }
}

export function formatRailChannelMonogram(name: string): string {
  const cleaned = name.replace(/^#+\s*/, '').trim()
  if (!cleaned) {
    return '#'
  }
  const words = cleaned.split(/[\s\-_/]+/).filter(Boolean)
  if (words.length >= 2) {
    const first = Array.from(words[0]!)[0] ?? ''
    const second = Array.from(words[1]!)[0] ?? ''
    if (/[A-Za-z0-9]/.test(first) && /[A-Za-z0-9]/.test(second)) {
      return `${first}${second}`.toUpperCase()
    }
  }
  const chars = Array.from(cleaned).slice(0, 2).join('')
  return /^[A-Za-z0-9]+$/.test(chars) ? chars.toUpperCase() : chars
}

export function filterSidebarRosterGroups(
  rosterGroups: readonly PelagoRosterGroup[],
  query: string
): PelagoRosterGroup[] {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return [...rosterGroups]
  }
  const out: PelagoRosterGroup[] = []
  for (const group of rosterGroups) {
    if ((group.label ?? '').toLowerCase().includes(needle)) {
      out.push(group)
      continue
    }
    const matchingBots = group.bots.filter(
      (bot) =>
        bot.name.toLowerCase().includes(needle) ||
        (bot.org?.title?.toLowerCase().includes(needle) ?? false) ||
        (bot.org?.department?.toLowerCase().includes(needle) ?? false)
    )
    if (matchingBots.length > 0) {
      out.push({ ...group, bots: matchingBots })
    }
  }
  return out
}

export function filterSidebarChannelGroups(
  groups: readonly BotGroup[],
  query: string
): BotGroup[] {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return [...groups]
  }
  return groups.filter((group) => group.name.toLowerCase().includes(needle))
}
