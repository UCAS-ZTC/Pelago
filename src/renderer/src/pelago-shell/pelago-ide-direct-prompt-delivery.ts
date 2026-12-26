// Unified worktree right-sidebar AI agent prompt & draft delivery for FocusChatCapsule and Quick Chat direct-fallback.
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { sendStructuredAgentSessionMessage } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { resolvePelagoIdeColdStartAgent } from '@/components/editor/review-note-delivery/pelago-ide-review-note-delivery'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { launchPelagoIdeAgentSession } from './pelago-ide-agent-session-launch'
import {
  getPelagoIdeAgentComposerDraft,
  getPelagoIdeAgentSession,
  updatePelagoIdeAgentComposerDraft
} from './pelago-ide-agent-session-registry'
import {
  requestPelagoIdeNarrowSheet,
  setPelagoIdeRightAgentOpen
} from './pelago-ide-layout-store'

export type DirectWorktreeDeliveryResult = {
  ok: boolean
  kind: 'sent' | 'launched' | 'drafted' | 'unavailable'
  worktreeId: string | null
}

function focusColdStartInputSoon(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return
  }
  const focusInput = (): void => {
    const input = document.querySelector<HTMLTextAreaElement>('[data-pelago-ide-agent-input]')
    if (input) {
      input.focus()
      const end = input.value.length
      input.setSelectionRange(end, end)
    }
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(focusInput)
  } else {
    focusInput()
  }
}

function writeColdStartDraft(hostId: ExecutionHostId, worktreeId: string, text: string): void {
  const trimmed = text.trim()
  if (!trimmed) {
    return
  }
  const current = getPelagoIdeAgentComposerDraft(hostId, worktreeId).draft.trim()
  const nextDraft = current ? `${current}\n\n${trimmed}` : trimmed
  updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { draft: nextDraft })
  focusColdStartInputSoon()
}

function writeLiveSessionDraft(sessionId: string, tabId: string, text: string): void {
  const trimmed = text.trim()
  if (!trimmed) {
    return
  }
  const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
  const current = readNativeChatComposerDraft(scopeKey).text.trim()
  const nextText = current ? `${current}\n\n${trimmed}` : trimmed
  updateNativeChatComposerDraft(scopeKey, { text: nextText }, 'immediate')
  requestNativeChatComposerFocus(tabId)
}

function resolveTargetWorktreeId(explicitWorktreeId?: string | null): string | null {
  const state = useAppStore.getState()
  if (explicitWorktreeId) {
    return explicitWorktreeId
  }
  if (state.activeWorktreeId) {
    return state.activeWorktreeId
  }
  for (const list of Object.values(state.worktreesByRepo ?? {})) {
    const first = list?.[0]
    if (first?.id) {
      return first.id
    }
  }
  return null
}

/**
 * Delivers a prompt or draft into the active worktree's right-sidebar AI agent pane.
 * Never silently drops text: if sending or cold-start launch cannot run (e.g., offline or no model configured),
 * it preserves the text inside the expanded right-sidebar composer draft and focuses it.
 */
export async function deliverPromptToActiveWorktreeAgent(
  rawText: string,
  options: {
    worktreeId?: string | null
    mode?: 'send' | 'draft'
    switchToTerminalView?: boolean
  } = {}
): Promise<DirectWorktreeDeliveryResult> {
  const trimmed = rawText.trim()
  const mode = options.mode ?? 'send'
  const state = useAppStore.getState()
  const worktreeId = resolveTargetWorktreeId(options.worktreeId)

  if (options.switchToTerminalView) {
    state.setActiveView('terminal')
    if (worktreeId && state.activeWorktreeId !== worktreeId) {
      state.setActiveWorktree?.(worktreeId)
    }
  }
  setPelagoIdeRightAgentOpen(true)
  requestPelagoIdeNarrowSheet('right')

  if (!worktreeId) {
    return { ok: false, kind: 'unavailable', worktreeId: null }
  }
  const hostId = resolveStructuredAgentSessionOwner(state, worktreeId) ?? LOCAL_EXECUTION_HOST_ID
  const liveSession = getPelagoIdeAgentSession(hostId, worktreeId)

  if (!trimmed) {
    if (liveSession) {
      requestNativeChatComposerFocus(liveSession.tabId)
    } else {
      focusColdStartInputSoon()
    }
    return { ok: true, kind: 'drafted', worktreeId }
  }

  if (liveSession) {
    if (mode === 'draft') {
      writeLiveSessionDraft(liveSession.sessionId, liveSession.tabId, trimmed)
      return { ok: true, kind: 'drafted', worktreeId }
    }
    const runtimeTarget = structuredAgentSessionTargetForHost(liveSession.hostId)
    if (runtimeTarget) {
      const sent = sendStructuredAgentSessionMessage({
        sessionId: liveSession.sessionId,
        target: runtimeTarget,
        text: trimmed,
        callerKeepsText: true
      })
      if (sent) {
        const outcome = await sent.outcome.catch(() => 'refused' as const)
        if (outcome === 'recorded' || outcome === 'unconfirmed') {
          requestNativeChatComposerFocus(liveSession.tabId)
          return { ok: true, kind: 'sent', worktreeId }
        }
      }
    }
    writeLiveSessionDraft(liveSession.sessionId, liveSession.tabId, trimmed)
    return { ok: true, kind: 'drafted', worktreeId }
  }

  if (mode === 'draft') {
    writeColdStartDraft(hostId, worktreeId, trimmed)
    return { ok: true, kind: 'drafted', worktreeId }
  }

  const coldStartAgent = resolvePelagoIdeColdStartAgent(state, hostId, worktreeId)
  const runtimeTarget = structuredAgentSessionTargetForHost(hostId)
  if (!coldStartAgent || !runtimeTarget) {
    writeColdStartDraft(hostId, worktreeId, trimmed)
    return { ok: true, kind: 'drafted', worktreeId }
  }

  const draftState = getPelagoIdeAgentComposerDraft(hostId, worktreeId)
  const activeFileId = state.activeFileIdByWorktree[worktreeId] ?? state.activeFileId
  const activeFile = state.openFiles.find(
    (file) => file.id === activeFileId && file.worktreeId === worktreeId
  )
  try {
    const outcome = await launchPelagoIdeAgentSession({
      target: runtimeTarget,
      hostId,
      worktreeId,
      agent: coldStartAgent,
      agentMode: draftState.agentMode ?? 'agent',
      defaultModelFabric: state.settings?.pelagoDefaultModelFabric ?? null,
      activeRelativePath: activeFile?.relativePath ?? null,
      prompt: trimmed,
      isCurrent: () => true
    })
    if (outcome.ok === true) {
      return { ok: true, kind: 'launched', worktreeId }
    }
  } catch {
    // Fall through to preserve the user's prompt in the right-sidebar composer draft.
  }

  writeColdStartDraft(hostId, worktreeId, trimmed)
  return { ok: true, kind: 'drafted', worktreeId }
}
