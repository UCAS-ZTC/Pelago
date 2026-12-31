// Renderer-side fail-closed guard & tab close handler for main's hourly archived chat sweep.
import { isBotChatTab } from '@/components/bots/bot-workspace'
import {
  hasUnsavedNativeChatComposerDraftChange,
  load as draftLoadState
} from '@/components/native-chat/drafts/native-chat-composer-draft-memory'
import {
  nativeChatComposerDraftStorage,
  parseStoredNativeChatComposerDraft
} from '@/components/native-chat/drafts/native-chat-composer-draft-storage'
import {
  isNativeChatComposerDraftUnsaved,
  readNativeChatComposerDraft
} from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { isUnifiedTabPinned } from '@/store/slices/tabs/closing/pinned-tab-close-guard'
import { useAppStore } from '@/store/index'
import type {
  ArchivedChatTabCloseReply,
  ArchivedChatTabCloseRequest
} from '../../../../../shared/workspace-layout/client-views/session-tab-close'
import { resolveWindowTabIdForHostTab } from './host-session-tab-target'

type DraftCheckResult = 'none' | 'draft' | 'uncertain'

async function checkSessionDrafts(sessionIds: readonly string[]): Promise<DraftCheckResult> {
  const uniqueIds = [...new Set(sessionIds.filter(Boolean))]
  for (const sessionId of uniqueIds) {
    const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
    const live = readNativeChatComposerDraft(scopeKey)
    if (
      live.text.trim().length > 0 ||
      live.images.length > 0 ||
      hasUnsavedNativeChatComposerDraftChange(scopeKey) ||
      isNativeChatComposerDraftUnsaved(scopeKey)
    ) {
      return 'draft'
    }
  }
  if (!draftLoadState.hydrated) {
    const storage = nativeChatComposerDraftStorage()
    for (const sessionId of uniqueIds) {
      const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
      try {
        const raw = await storage.read(scopeKey)
        if (raw === undefined || raw === null) {
          continue
        }
        const parsed = parseStoredNativeChatComposerDraft(raw)
        if (!parsed) {
          // Corrupted stored draft record: fail closed rather than risk closing a tab with user text.
          return 'uncertain'
        }
        if (parsed.text.trim().length > 0 || parsed.images.length > 0) {
          return 'draft'
        }
      } catch {
        return 'uncertain'
      }
    }
  }
  return 'none'
}

function findMatchingTab(
  worktreeId: string,
  tabId: string,
  sessionIds: readonly string[]
) {
  const store = useAppStore.getState()
  const localTabId = resolveWindowTabIdForHostTab(worktreeId, tabId)
  const tabs = store.unifiedTabsByWorktree[worktreeId] ?? []
  const tab =
    tabs.find((entry) => entry.id === localTabId) ??
    tabs.find(
      (entry) => entry.contentType === 'agent-session' && sessionIds.includes(entry.entityId)
    )
  return { store, tab }
}

function syncGuardRefusal(
  worktreeId: string,
  tabId: string,
  sessionIds: readonly string[]
): { ok: false; reason: NonNullable<ArchivedChatTabCloseReply['reason']> } | { ok: true; tabId: string; allSessionIds: string[] } {
  const { store, tab } = findMatchingTab(worktreeId, tabId, sessionIds)
  if (!tab || tab.contentType !== 'agent-session') {
    return { ok: false, reason: 'not-found' }
  }
  if (isBotChatTab(tab, store)) {
    return { ok: false, reason: 'home' }
  }
  if (tab.isPinned === true || isUnifiedTabPinned(store, worktreeId, tab.id)) {
    return { ok: false, reason: 'pinned' }
  }
  const groups = store.groupsByWorktree[worktreeId] ?? []
  if (groups.some((group) => group.activeTabId === tab.id)) {
    return { ok: false, reason: 'active' }
  }
  const allSessionIds = [...new Set([...sessionIds, tab.entityId])]
  return { ok: true, tabId: tab.id, allSessionIds }
}

/** Atomically checks live pin, active-tab, Home, and unsent-draft state before closing an archived chat tab. */
export async function handleArchivedChatTabCloseRequest(
  request: ArchivedChatTabCloseRequest
): Promise<ArchivedChatTabCloseReply> {
  const initial = syncGuardRefusal(request.worktreeId, request.tabId, request.sessionIds)
  if (!initial.ok) {
    return { requestId: request.requestId, closed: false, reason: initial.reason }
  }
  const draftState = await checkSessionDrafts(initial.allSessionIds)
  if (draftState === 'draft') {
    return { requestId: request.requestId, closed: false, reason: 'draft' }
  }
  if (draftState === 'uncertain') {
    return { requestId: request.requestId, closed: false, reason: 'uncertain' }
  }
  // Re-verify synchronous guards after any async IndexedDB draft lookup.
  const rechecked = syncGuardRefusal(request.worktreeId, request.tabId, request.sessionIds)
  if (!rechecked.ok) {
    return { requestId: request.requestId, closed: false, reason: rechecked.reason }
  }
  for (const sessionId of rechecked.allSessionIds) {
    const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
    const live = readNativeChatComposerDraft(scopeKey)
    if (
      live.text.trim().length > 0 ||
      live.images.length > 0 ||
      hasUnsavedNativeChatComposerDraftChange(scopeKey) ||
      isNativeChatComposerDraftUnsaved(scopeKey)
    ) {
      return { requestId: request.requestId, closed: false, reason: 'draft' }
    }
  }
  try {
    const closed =
      useAppStore
        .getState()
        .closeUnifiedTab(rechecked.tabId, { recordInteraction: false }) !== null
    return closed
      ? { requestId: request.requestId, closed: true }
      : { requestId: request.requestId, closed: false, reason: 'not-found' }
  } catch {
    return { requestId: request.requestId, closed: false, reason: 'error' }
  }
}

export function registerArchivedChatTabCloseHandler(unsubs: (() => void)[]): void {
  const { onArchivedChatTabCloseRequest, replyArchivedChatTabClose } = window.api.ui
  if (!onArchivedChatTabCloseRequest || !replyArchivedChatTabClose) {
    return
  }
  unsubs.push(
    onArchivedChatTabCloseRequest((request) => {
      void handleArchivedChatTabCloseRequest(request).then(replyArchivedChatTabClose)
    })
  )
}
