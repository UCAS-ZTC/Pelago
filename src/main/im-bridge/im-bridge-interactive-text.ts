// Inbound owner free-text reply consumer for armed IM structured questions & pipeline gate retry notes.
import type { ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImApprovalSyncHost, ImMarkResolvedOptions } from './im-bridge-approval-executor'
import type { ImApprovalCardUpdater } from './im-bridge-approval-tracking'
import type { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImInboundMessage } from './im-bridge-inbound-types'
import {
  buildQuestionAnswersArray,
  submitQuestionAnswersToHost
} from './im-bridge-interactive-handlers'
import {
  renderQuestionWizardCard,
  type ImInteractivePromptStore,
  type ImQuestionWizardState
} from './im-bridge-interactive-questions'
import type { ImRenderedCardPayload } from './im-bridge-prompt-cards'

const MAX_INTERACTIVE_TEXT_CHARS = 2_000

export type ImTextReplyConsumeResult =
  | { handled: false }
  | { handled: true; replyText: string }

/** Intercepts verified owner text replies targeting an armed free-text question or pipeline retry-note prompt. */
export async function consumeOwnerInteractiveTextReply(input: {
  msg: ImInboundMessage
  owner: ImBridgeOwnerBinding
  prompts: ImInteractivePromptStore
  callbacks: ImBridgeCallbackRegistry
  getHost: () => ImApprovalSyncHost | null
  getSecrets: () => Promise<string[]>
  updateApprovalCard: ImApprovalCardUpdater
  markResolved: (
    targetKey: string,
    banner: string,
    opts?: ImMarkResolvedOptions
  ) => Promise<ImRenderedCardPayload | undefined>
  withTargetLock?: <T>(targetKey: string, fn: () => Promise<T>) => Promise<T>
  retryPipelineGateWithNote?: (args: {
    proposalId: string
    runId: string
    expectedScreenAskId?: string
    expectedStepExecId?: string
    note: string
    channel: ImInboundMessage['channel']
  }) => Promise<{ ok: true; message: string } | { ok: false; message: string }>
  locale?: ImBridgeLocale
}): Promise<ImTextReplyConsumeResult> {
  const rawText = sliceAtCodeUnitLimit(input.msg.text.trim(), MAX_INTERACTIVE_TEXT_CHARS)
  if (!rawText || rawText.startsWith('/')) {
    return { handled: false }
  }
  if (rawText.startsWith('@') && !input.msg.replyToMessageId) {
    return { handled: false }
  }
  await input.prompts.ensureHydrated()
  const initialMatch = input.prompts.findTextPromptForOwner(
    input.msg.channel,
    input.owner.dmChatId,
    input.owner.ownerUserId,
    input.msg.replyToMessageId
  )
  if (!initialMatch) {
    return { handled: false }
  }
  const runLocked = input.withTargetLock
    ? <T>(fn: () => Promise<T>) => input.withTargetLock!(initialMatch.targetKey, fn)
    : <T>(fn: () => Promise<T>) => fn()

  return runLocked(async () => {
    const matched = input.prompts.get(initialMatch.targetKey, initialMatch.channel)
    if (!matched) {
      return { handled: false }
    }
    const copy = imCopy(input.locale)
    const secrets = await input.getSecrets().catch(() => [])
    const safeSnippet = sliceAtCodeUnitLimit(scrubDirectToolText(rawText, secrets), 120)

    if (matched.state.kind === 'gate_note') {
      if (!input.retryPipelineGateWithNote) {
        await input.prompts.deleteTarget(matched.targetKey)
        return { handled: true, replyText: 'Pipeline gate retry is unavailable; use `/pipeline resume`.' }
      }
      const res = await input.retryPipelineGateWithNote({
        proposalId: matched.state.proposalId,
        runId: matched.state.runId,
        ...(matched.state.screenAskId ? { expectedScreenAskId: matched.state.screenAskId } : {}),
        ...(matched.state.expectedStepExecId ? { expectedStepExecId: matched.state.expectedStepExecId } : {}),
        note: rawText,
        channel: input.msg.channel
      })
      await input.prompts.deleteTarget(matched.targetKey)
      const safeMsg = scrubDirectToolText(res.message, secrets)
      if (!res.ok) {
        return { handled: true, replyText: safeMsg }
      }
      await input.markResolved(matched.targetKey, copy.bannerRetriedNote(input.msg.channel, safeSnippet))
      return { handled: true, replyText: safeMsg }
    }

    const curQ = matched.state.questions[matched.state.stepIndex]
    if (!curQ) {
      await input.prompts.deleteTarget(matched.targetKey)
      return { handled: false }
    }
    // Reject free-text reply when the current question has options and does NOT allow free-text input.
    if (!matched.state.awaitingTextInput && curQ.options.length > 0 && !curQ.freeTextQuestionId) {
      return { handled: true, replyText: copy.toastNoFreeText }
    }

    const host = input.getHost()
    if (!host) {
      return { handled: true, replyText: 'Session host is not active; please retry or answer in Pelago Desktop.' }
    }
    const wizard: ImQuestionWizardState = {
      ...matched.state,
      answers: { ...matched.state.answers }
    }
    const prev = wizard.answers[curQ.id] ?? { optionIds: [] }
    // For single-choice questions, clear optionIds so host `answerCount === 1` validation passes cleanly.
    wizard.answers[curQ.id] = { optionIds: curQ.multiSelect ? prev.optionIds : [], other: rawText }
    wizard.awaitingTextInput = false

    const updateCardInPlace = async (nextState: ImQuestionWizardState): Promise<void> => {
      input.callbacks.invalidateTargetChannel(matched.targetKey, matched.channel)
      const nextCard = renderQuestionWizardCard({
        state: nextState,
        channel: matched.channel,
        ownerUserId: matched.ownerUserId,
        targetKey: matched.targetKey,
        secrets,
        callbacks: input.callbacks,
        locale: input.locale
      })
      for (const msgId of matched.cardMessageIds) {
        await input
          .updateApprovalCard({
            channel: matched.channel,
            dmChatId: matched.dmChatId,
            messageId: msgId,
            card: nextCard
          })
          .catch(() => undefined)
      }
    }

    if (wizard.stepIndex + 1 < wizard.questions.length) {
      wizard.stepIndex += 1
      const nextQ = wizard.questions[wizard.stepIndex]
      wizard.awaitingTextInput = Boolean(nextQ && nextQ.options.length === 0)
      await input.prompts.save({
        targetKey: matched.targetKey,
        channel: matched.channel,
        dmChatId: matched.dmChatId,
        ownerUserId: matched.ownerUserId,
        state: wizard
      })
      await updateCardInPlace(wizard)
      return {
        handled: true,
        replyText: copy.toastNextStep(wizard.stepIndex + 1, wizard.questions.length)
      }
    }

    const submitted = await submitQuestionAnswersToHost({
      host,
      channel: matched.channel,
      sessionId: wizard.sessionId,
      itemId: wizard.itemId,
      ...(wizard.screenAskId ? { expectedScreenAskId: wizard.screenAskId } : {}),
      answers: buildQuestionAnswersArray(wizard)
    })
    if (!submitted.ok) {
      if (submitted.stale) {
        const msg = submitted.conflict409 ? copy.stalePromptConflict409 : copy.bannerResolvedDesktop
        await input.prompts.deleteTarget(matched.targetKey)
        await input.markResolved(matched.targetKey, msg)
        return { handled: true, replyText: msg }
      }
      // Keep prompt alive and re-render fresh tokens on non-stale validation/transient error!
      await updateCardInPlace(matched.state)
      return { handled: true, replyText: scrubDirectToolText(submitted.message, secrets) }
    }
    await input.prompts.deleteTarget(matched.targetKey)
    await input.markResolved(matched.targetKey, copy.bannerAnswered(input.msg.channel, safeSnippet))
    return { handled: true, replyText: copy.toastSubmitted(wizard.botName || 'Agent') }
  })
}
