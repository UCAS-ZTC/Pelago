// Warm and cold-start review-note / add-to-chat delivery into Engineering Mode's right-sidebar AI Coding Agent panel.
import { toast } from 'sonner'
import { appendQuoteToChatDraft } from '@/components/native-chat/drafts/native-chat-selection-quote-draft'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { sendStructuredAgentSessionMessage } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { track } from '@/diagnostics/telemetry/telemetry'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { selectKnownWorktreeById } from '@/store/workspaces/selection/known-worktree-selection'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import type { NotesSendAgentTarget } from '@/lib/agent-session/messaging/notes-send-agent-targets'
import type { ActiveAgentNotesSendResult } from '@/lib/agent-session/messaging/terminal/active-agent-note-send-result'
import { agentKindForAgentType } from '@/lib/agent-status/aggregation/worktree-agent-status'
import { resolvePelagoIdeWslDistro } from '@/pelago-shell/pelago-ide-agent-quick-prompts'
import { resolvePelagoIdeAvailableAgents } from '@/pelago-shell/pelago-ide-agent-readiness'
import { launchPelagoIdeAgentSession } from '@/pelago-shell/pelago-ide-agent-session-launch'
import {
  getPelagoIdeAgentComposerDraft,
  getPelagoIdeAgentSession,
  updatePelagoIdeAgentComposerDraft,
  type PelagoIdeAgentSessionRecord
} from '@/pelago-shell/pelago-ide-agent-session-registry'
import {
  isPelagoIdeDedicatedEditorActive,
  requestPelagoIdeNarrowSheet,
  setPelagoIdeRightAgentOpen
} from '@/pelago-shell/pelago-ide-layout-store'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { LaunchSource } from '../../../../../shared/telemetry/schemas/telemetry-property-schemas'

export const PELAGO_IDE_PANE_KEY_PREFIX = 'pelago-ide:'
export const PELAGO_IDE_COLD_START_PANE_KEY = `${PELAGO_IDE_PANE_KEY_PREFIX}cold-start`

export function isPelagoIdeSendTarget(target: NotesSendAgentTarget): boolean {
  return (
    target.paneKey.startsWith(PELAGO_IDE_PANE_KEY_PREFIX) &&
    target.messageTarget.kind === 'structured-session'
  )
}

/** Resolves the coding agent that Engineering Mode's right sidebar can cold-start for this workspace. */
export function resolvePelagoIdeColdStartAgent(
  state: AppState,
  hostId: ExecutionHostId,
  worktreeId: string,
  overrides?: {
    disabledTuiAgents?: readonly TuiAgent[] | null
    pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  }
): TuiAgent | null {
  if (!structuredAgentSessionTargetForHost(hostId)) {
    return null
  }
  const activeWorktree = selectKnownWorktreeById(state, worktreeId)
  const isWslWorktree = Boolean(resolvePelagoIdeWslDistro(state, worktreeId, activeWorktree, hostId))
  const availableAgents = resolvePelagoIdeAvailableAgents({
    detectedAgents: readDetectedAgentsForWorktree(state, worktreeId),
    hostId,
    isWslWorktree,
    pelagoDirectReady: true,
    fabricLoading: false,
    disabledTuiAgents: overrides?.disabledTuiAgents ?? state.settings?.disabledTuiAgents,
    pelagoEnabledExternalAgents:
      overrides?.pelagoEnabledExternalAgents ?? state.settings?.pelagoEnabledExternalAgents ?? []
  })
  if (availableAgents.length === 0) {
    return null
  }
  const persisted = getPelagoIdeAgentComposerDraft(hostId, worktreeId)
  return persisted.selectedAgent && availableAgents.includes(persisted.selectedAgent)
    ? persisted.selectedAgent
    : (availableAgents[0] ?? null)
}

/** Builds a top-priority right-sidebar Coding Assistant menu target for both active and cold-start sessions. */
export function buildPelagoIdeSendTarget(args: {
  state: AppState
  hostId: ExecutionHostId
  worktreeId: string
  ideAgentSession: PelagoIdeAgentSessionRecord | null
  isEngineeringIde: boolean
  disabledTuiAgents?: readonly TuiAgent[] | null
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  t: Translate
}): NotesSendAgentTarget | null {
  const {
    state,
    hostId,
    worktreeId,
    ideAgentSession,
    isEngineeringIde,
    disabledTuiAgents,
    pelagoEnabledExternalAgents,
    t
  } = args
  if (ideAgentSession) {
    return {
      paneKey: `${PELAGO_IDE_PANE_KEY_PREFIX}${ideAgentSession.sessionId}`,
      tabId: ideAgentSession.tabId,
      messageTarget: { kind: 'structured-session', sessionId: ideAgentSession.sessionId },
      agentType: ideAgentSession.agent,
      tabTitle: ideAgentSession.title || t('pelago.ide.agentTitle', 'AI Coding Agent'),
      status: 'eligible'
    }
  }
  if (!isEngineeringIde) {
    return null
  }
  const coldStartAgent = resolvePelagoIdeColdStartAgent(state, hostId, worktreeId, {
    disabledTuiAgents,
    pelagoEnabledExternalAgents
  })
  if (!coldStartAgent) {
    return null
  }
  return {
    paneKey: PELAGO_IDE_COLD_START_PANE_KEY,
    tabId: PELAGO_IDE_COLD_START_PANE_KEY,
    messageTarget: { kind: 'structured-session', sessionId: PELAGO_IDE_COLD_START_PANE_KEY },
    agentType: coldStartAgent,
    tabTitle: t('pelago.ide.agentTitle', 'AI Coding Agent'),
    status: 'eligible'
  }
}

export function resolvePelagoIdeSendTargetEligibility(
  target: NotesSendAgentTarget,
  worktreeId: string
): { status: 'eligible' } | { status: 'disabled'; disabledReason: string } {
  const goneReason = translate(
    'auto.components.editor.ReviewNotesSendMenu.chatGone',
    'Chat is no longer open'
  )
  const state = useAppStore.getState()
  const hostId = resolveStructuredAgentSessionOwner(state, worktreeId) ?? LOCAL_EXECUTION_HOST_ID
  if (target.paneKey === PELAGO_IDE_COLD_START_PANE_KEY) {
    if (
      getPelagoIdeAgentSession(hostId, worktreeId) !== null ||
      (isPelagoIdeDedicatedEditorActive(worktreeId) &&
        resolvePelagoIdeColdStartAgent(state, hostId, worktreeId) !== null)
    ) {
      return { status: 'eligible' }
    }
    return { status: 'disabled', disabledReason: goneReason }
  }
  const liveIdeSession = getPelagoIdeAgentSession(hostId, worktreeId)
  return liveIdeSession &&
    target.messageTarget.kind === 'structured-session' &&
    liveIdeSession.sessionId === target.messageTarget.sessionId
    ? { status: 'eligible' }
    : { status: 'disabled', disabledReason: goneReason }
}

function appendToColdStartDraft(hostId: ExecutionHostId, worktreeId: string, prompt: string): void {
  const currentDraft = getPelagoIdeAgentComposerDraft(hostId, worktreeId).draft
  const trimmedPrompt = prompt.trim()
  const nextDraft = currentDraft.trim()
    ? `${currentDraft.replace(/\s+$/, '')}\n\n${trimmedPrompt}\n`
    : `${trimmedPrompt}\n`
  updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { draft: nextDraft })
  if (typeof window !== 'undefined') {
    const focusInput = () => {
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
}

function revealRightIdeAgentPanel(): void {
  setPelagoIdeRightAgentOpen(true)
  requestPelagoIdeNarrowSheet('right')
}

export function deliverToPelagoIdeAgentTarget(args: {
  target: NotesSendAgentTarget
  worktreeId: string
  prompt: string
  mode: 'send' | 'add-to-chat'
  launchSource: LaunchSource
  canSendPrompt?: () => boolean
  onPromptDelivered?: () => void
  runNotesSend: (
    send: () => Promise<ActiveAgentNotesSendResult>,
    onSent: () => void,
    options?: { explicitTarget?: boolean; structured?: boolean }
  ) => void
}): void {
  const { target, worktreeId, prompt, mode, launchSource, canSendPrompt, onPromptDelivered, runNotesSend } =
    args
  const state = useAppStore.getState()
  const hostId = resolveStructuredAgentSessionOwner(state, worktreeId) ?? LOCAL_EXECUTION_HOST_ID
  const liveIdeSession = getPelagoIdeAgentSession(hostId, worktreeId)
  const isColdStart = target.paneKey === PELAGO_IDE_COLD_START_PANE_KEY

  if (!isColdStart && (!liveIdeSession || target.messageTarget.kind !== 'structured-session' || liveIdeSession.sessionId !== target.messageTarget.sessionId)) {
    toast.message(
      translate('auto.components.editor.ReviewNotesSendMenu.chatGone', 'Chat is no longer open')
    )
    return
  }

  revealRightIdeAgentPanel()

  if (liveIdeSession) {
    if (mode === 'add-to-chat') {
      appendQuoteToChatDraft(structuredAgentSessionDraftScopeKey(liveIdeSession.sessionId), prompt)
      requestNativeChatComposerFocus(liveIdeSession.tabId)
      return
    }
    if (canSendPrompt && !canSendPrompt()) {
      return
    }
    const runtimeTarget = structuredAgentSessionTargetForHost(liveIdeSession.hostId)
    runNotesSend(
      async (): Promise<ActiveAgentNotesSendResult> => {
        if (!runtimeTarget) {
          return { status: 'not-writable', code: 'session-send-refused' }
        }
        const sent = sendStructuredAgentSessionMessage({
          sessionId: liveIdeSession.sessionId,
          target: runtimeTarget,
          text: prompt.trim(),
          callerKeepsText: true
        })
        if (!sent) {
          return { status: 'not-ready', code: 'session-send-refused' }
        }
        const outcome = await sent.outcome
        return outcome === 'recorded'
          ? { status: 'sent' }
          : outcome === 'unconfirmed'
            ? { status: 'unconfirmed', code: 'runtime-unverifiable' }
            : { status: 'not-writable', code: 'session-send-refused' }
      },
      () => {
        onPromptDelivered?.()
        track('agent_prompt_sent', {
          agent_kind: agentKindForAgentType(target.agentType),
          launch_source: launchSource,
          request_kind: 'followup'
        })
      },
      { explicitTarget: true, structured: true }
    )
    return
  }

  // Cold-start right-sidebar Coding Assistant path
  if (mode === 'add-to-chat') {
    appendToColdStartDraft(hostId, worktreeId, prompt)
    return
  }
  if (canSendPrompt && !canSendPrompt()) {
    return
  }
  const coldStartAgent = resolvePelagoIdeColdStartAgent(state, hostId, worktreeId)
  const runtimeTarget = structuredAgentSessionTargetForHost(hostId)
  if (!coldStartAgent || !runtimeTarget) {
    appendToColdStartDraft(hostId, worktreeId, prompt)
    return
  }
  const draftState = getPelagoIdeAgentComposerDraft(hostId, worktreeId)
  const activeFileId = state.activeFileIdByWorktree[worktreeId] ?? state.activeFileId
  const activeFile = state.openFiles.find((f) => f.id === activeFileId && f.worktreeId === worktreeId)
  runNotesSend(
    async (): Promise<ActiveAgentNotesSendResult> => {
      const outcome = await launchPelagoIdeAgentSession({
        target: runtimeTarget,
        hostId,
        worktreeId,
        agent: coldStartAgent,
        agentMode: draftState.agentMode ?? 'agent',
        defaultModelFabric: state.settings?.pelagoDefaultModelFabric ?? null,
        activeRelativePath: activeFile?.relativePath ?? null,
        prompt: prompt.trim(),
        isCurrent: () => true
      })
      if (outcome.ok === true) {
        return { status: 'sent' }
      }
      // Preserve notes in the right-sidebar composer so the user can configure Model Fabric or switch agents without losing them.
      appendToColdStartDraft(hostId, worktreeId, prompt)
      return { status: 'not-writable', code: 'session-send-refused' }
    },
    () => {
      onPromptDelivered?.()
      track('agent_prompt_sent', {
        agent_kind: agentKindForAgentType(coldStartAgent),
        launch_source: launchSource,
        request_kind: 'new'
      })
    },
    { explicitTarget: true, structured: true }
  )
}
