import { useCallback, type RefObject } from 'react'
import { useBotLinkPrompt } from '@/lib/agent-session/open/bot-link-item-target'
import { pendingPromptsAllUnanswerableHere } from '../../../../../shared/agent-session/requests/prompts/agent-session-approval-subject'
import type { StructuredPromptItem } from '../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import { chatApprovalFromJournal } from '../../../../../shared/native-chat/input/native-chat-interactive-prompt'
import { structuredAgentSessionDraftScopeKey } from '../drafts/native-chat-draft-scope'
import { readNativeChatComposerDraft } from '../drafts/native-chat-composer-draft-store'
import { cancelStructuredPrompt } from '../session/structured/writes/native-chat-structured-stop-controls'
import type { useStructuredAgentSession } from '../session/structured/use-structured-agent-session'
import type { useStructuredPromptResponseHold } from './use-structured-prompt-response-hold'
import {
  findApprovalDeclineOptionId,
  useApprovalTypingGuard
} from './native-chat-typing-approval-guard'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useNativeChatEmployeeHere } from '../secrets/use-native-chat-employee-here'
import { useNativeChatQuestionDraftRecovery } from './native-chat-question-draft-recovery'
import type { NativeChatApprovalTypingGuardCue } from './NativeChatApprovalTypingGuardBanner'

type PromptResponse = ReturnType<typeof useStructuredPromptResponseHold>
type StructuredController = ReturnType<typeof useStructuredAgentSession>

/**
 * Composes W0-08 structured-session prompt guards (1.5s active-typing approval guard + safe
 * redirect, and expired/cancelled/superseded question card draft recovery).
 */
export function useNativeChatStructuredUxGuards(args: {
  pane: {
    sessionId: string
    tabId?: string
    target?: RuntimeClientTarget
    isVisible: boolean
    isFocusedGroup: boolean
  }
  controller: StructuredController
  promptResponse: PromptResponse
  answerInputRef: RefObject<HTMLTextAreaElement | null>
  readFailedFinal: boolean
  botServerDown: boolean
  onFocusApproval?: () => void
}): {
  prompt: StructuredPromptItem | null
  promptsUnanswerable: boolean
  composerShown: boolean
  draftScopeKey: string
  promptKey: string | undefined
  promptCardProps: {
    prompt: StructuredPromptItem | null
    promptResponse: PromptResponse
    draftScopeKey: string
    approvalTypingGuardCue: NativeChatApprovalTypingGuardCue | undefined
    onFocusApproval: () => void
    onCancel: () => void
    shouldFocus: boolean
    answerInputRef: RefObject<HTMLTextAreaElement | null>
    keepSecretsEnabled: boolean
  }
  onBeforeComposerSend: () => void
} {
  const { pane, controller, promptResponse, answerInputRef } = args
  const keepSecretsEnabled = useNativeChatEmployeeHere(
    pane.tabId ?? '',
    pane.target
      ? { runtime: pane.target.kind === 'local' ? 'local' : 'remote', worktreeId: undefined }
      : undefined
  )
  const prompt = useBotLinkPrompt(pane.sessionId, controller.prompts)
  const promptsUnanswerable = pendingPromptsAllUnanswerableHere(controller.prompts)
  const draftScopeKey = structuredAgentSessionDraftScopeKey(pane.sessionId)
  const promptKey = prompt ? `${prompt.itemId}:${prompt.revision}` : null
  const isApproval = prompt?.body.kind === 'approval' && !promptsUnanswerable
  const isQuestion = prompt?.body.kind === 'question' && !promptsUnanswerable

  const hasDraft = useCallback(
    () => readNativeChatComposerDraft(draftScopeKey).text.trim().length > 0,
    [draftScopeKey]
  )
  const approvalGuard = useApprovalTypingGuard({
    scopeKey: draftScopeKey,
    approvalPromptKey: isApproval ? promptKey : null,
    hasDraft
  })

  useNativeChatQuestionDraftRecovery({
    draftScopeKey,
    activeQuestionKey: isQuestion ? promptKey : null
  })

  const onCancelPrompt = useCallback(
    () => cancelStructuredPrompt(controller, prompt),
    [controller, prompt]
  )

  const onBeforeComposerSend = useCallback(() => {
    if (
      promptsUnanswerable ||
      !prompt ||
      prompt.body.kind !== 'approval' ||
      !approvalGuard.keepComposerOpen
    ) {
      return
    }
    const approval = chatApprovalFromJournal(prompt.body)
    const declineOptionId = findApprovalDeclineOptionId(approval.options)
    if (declineOptionId) {
      void promptResponse.respond(prompt, { kind: 'option', optionId: declineOptionId })
    } else {
      onCancelPrompt()
    }
    approvalGuard.releaseGuard()
  }, [approvalGuard, onCancelPrompt, prompt, promptResponse, promptsUnanswerable])

  const onFocusApproval = useCallback(() => {
    approvalGuard.releaseGuard()
    args.onFocusApproval?.()
  }, [approvalGuard, args])

  const approvalTypingGuardCue: NativeChatApprovalTypingGuardCue | undefined =
    approvalGuard.typingGuarded ? 'typing' : approvalGuard.redirectMode ? 'redirect' : undefined
  const composerShown =
    (prompt === null || promptsUnanswerable || approvalGuard.keepComposerOpen) &&
    !args.readFailedFinal &&
    !args.botServerDown

  return {
    prompt,
    promptsUnanswerable,
    composerShown,
    draftScopeKey,
    promptKey: promptKey ?? undefined,
    promptCardProps: {
      prompt,
      promptResponse,
      draftScopeKey,
      approvalTypingGuardCue,
      onFocusApproval,
      onCancel: onCancelPrompt,
      shouldFocus:
        !promptsUnanswerable &&
        !approvalGuard.keepComposerOpen &&
        pane.isVisible &&
        pane.isFocusedGroup,
      answerInputRef,
      keepSecretsEnabled
    },
    onBeforeComposerSend
  }
}
