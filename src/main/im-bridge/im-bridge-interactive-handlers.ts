// Execution handlers for stateful IM question wizards (multi-select / free-text / multi-step) & gate retry notes.
import type {
  ImApprovalSyncHost,
  ImCallbackTapOutcome,
  ImMarkResolvedOptions
} from './im-bridge-approval-executor'
import type { ImBridgeCallbackRegistry, StoredImCallbackEntry } from './im-bridge-callback-registry'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import {
  buildQuestionAnswersArray,
  cancelQuestionPromptOnHost,
  submitQuestionAnswersToHost
} from './im-bridge-interactive-host'
import {
  renderQuestionWizardCard,
  type ImInteractivePromptStore,
  type ImQuestionWizardState
} from './im-bridge-interactive-questions'
import type { ImRenderedCardPayload } from './im-bridge-prompt-cards'

export {
  buildQuestionAnswersArray,
  cancelQuestionPromptOnHost,
  submitQuestionAnswersToHost
} from './im-bridge-interactive-host'

/** Handles stateful interactive taps: toggle, custom text arm, submit/advance, cancel & gate retry note. */
export async function executeInteractivePromptCallback(input: {
  entry: StoredImCallbackEntry
  originMessageId?: string
  dmChatId: string
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  prompts: ImInteractivePromptStore
  getHost: () => ImApprovalSyncHost | null
  markResolved: (
    targetKey: string,
    banner: string,
    opts?: ImMarkResolvedOptions
  ) => Promise<ImRenderedCardPayload | undefined>
  buildRetryNoteCard?: (
    proposalId: string,
    awaitingRetryNote: boolean
  ) => Promise<ImRenderedCardPayload | undefined>
  locale?: ImBridgeLocale
}): Promise<ImCallbackTapOutcome | null> {
  const { entry, prompts, callbacks, secrets, markResolved } = input
  const copy = imCopy(input.locale)
  const resolveOpts: ImMarkResolvedOptions = {
    originChannel: entry.channel,
    ...(input.originMessageId ? { originMessageId: input.originMessageId } : {}),
    backgroundCrossChannel: entry.channel === 'feishu'
  }

  if (entry.targetKind === 'governance_retry_note_cancel') {
    await prompts.deleteTarget(entry.targetKey)
    const card = await input.buildRetryNoteCard?.(entry.proposalId, false).catch(() => undefined)
    if (!card) {
      const updated = await markResolved(entry.targetKey, copy.bannerExpired, resolveOpts)
      return { ok: false, toastType: 'info', toastText: copy.bannerExpired, updatedCard: updated }
    }
    return { ok: true, toastType: 'info', toastText: copy.toastNoteDisarmed, updatedCard: card }
  }

  if (entry.targetKind === 'governance_retry_note') {
    // Verify proposal is STILL pending BEFORE arming/persisting gate_note (prevents stale 10m hijack).
    const card = await input.buildRetryNoteCard?.(entry.proposalId, true).catch(() => undefined)
    if (!card) {
      await prompts.deleteTarget(entry.targetKey)
      const updated = await markResolved(entry.targetKey, copy.bannerExpired, resolveOpts)
      return { ok: false, toastType: 'info', toastText: copy.bannerExpired, updatedCard: updated }
    }
    await prompts.save({
      targetKey: entry.targetKey,
      channel: entry.channel,
      dmChatId: input.dmChatId,
      ownerUserId: entry.ownerUserId,
      state: {
        kind: 'gate_note',
        proposalId: entry.proposalId,
        runId: entry.runId,
        ...(entry.screenAskId ? { screenAskId: entry.screenAskId } : {}),
        ...(entry.expectedStepExecId ? { expectedStepExecId: entry.expectedStepExecId } : {}),
        isHumanApproval: entry.isHumanApproval === true,
        summary: `Pipeline ${entry.runId}`
      },
      cardMessageId: input.originMessageId
    })
    return {
      ok: true,
      toastType: 'info',
      toastText: copy.toastNoteArmed(entry.isHumanApproval === true),
      updatedCard: card
    }
  }

  if (
    entry.targetKind !== 'inline_question_toggle' &&
    entry.targetKind !== 'inline_question_submit' &&
    entry.targetKind !== 'inline_question_text' &&
    entry.targetKind !== 'inline_question_cancel' &&
    entry.targetKind !== 'inline_question'
  ) {
    return null
  }

  const host = input.getHost()
  if (!host) {
    return { ok: false, toastType: 'error', toastText: 'Session host is not active.' }
  }

  const live = prompts.get(entry.targetKey, entry.channel)
  const reRenderChannelCard = (wizard: ImQuestionWizardState): ImRenderedCardPayload => {
    callbacks.invalidateTargetChannel(entry.targetKey, entry.channel)
    return renderQuestionWizardCard({
      state: wizard,
      channel: entry.channel,
      ownerUserId: entry.ownerUserId,
      targetKey: entry.targetKey,
      secrets,
      callbacks,
      locale: input.locale
    })
  }

  if (entry.targetKind === 'inline_question_cancel') {
    const expectedScreenAskId =
      entry.screenAskId ?? (live?.state.kind === 'question_wizard' ? live.state.screenAskId : undefined)
    const cancelled = await cancelQuestionPromptOnHost({
      host,
      channel: entry.channel,
      sessionId: entry.sessionId,
      itemId: entry.itemId,
      ...(expectedScreenAskId ? { expectedScreenAskId } : {})
    })
    if (!cancelled.ok) {
      if (cancelled.stale) {
        const msg = cancelled.conflict409 ? copy.stalePromptConflict409 : copy.bannerResolvedDesktop
        await prompts.deleteTarget(entry.targetKey)
        const updated = await markResolved(entry.targetKey, msg, resolveOpts)
        return {
          ok: false,
          toastType: cancelled.conflict409 ? 'warning' : 'info',
          toastText: msg,
          updatedCard: updated
        }
      }
      const updated = live?.state.kind === 'question_wizard' ? reRenderChannelCard(live.state) : undefined
      return { ok: false, toastType: 'error', toastText: cancelled.message, updatedCard: updated }
    }
    await prompts.deleteTarget(entry.targetKey)
    const banner = copy.bannerCancelled(entry.channel)
    const updated = await markResolved(entry.targetKey, banner, resolveOpts)
    return { ok: true, toastType: 'info', toastText: banner, updatedCard: updated }
  }

  if (!live || live.state.kind !== 'question_wizard') {
    if (entry.targetKind === 'inline_question') {
      return null
    }
    const updated = await markResolved(entry.targetKey, copy.bannerExpired, resolveOpts)
    return { ok: false, toastType: 'info', toastText: copy.bannerExpired, updatedCard: updated }
  }

  const wizard: ImQuestionWizardState = {
    ...live.state,
    answers: { ...live.state.answers }
  }

  if (entry.targetKind === 'inline_question_toggle') {
    const prev = wizard.answers[entry.questionId] ?? { optionIds: [] }
    const nextIds = prev.optionIds.includes(entry.optionId)
      ? prev.optionIds.filter((id) => id !== entry.optionId)
      : [...prev.optionIds, entry.optionId]
    wizard.answers[entry.questionId] = { ...prev, optionIds: nextIds }
    await prompts.save({
      targetKey: entry.targetKey,
      channel: entry.channel,
      dmChatId: input.dmChatId,
      ownerUserId: entry.ownerUserId,
      state: wizard,
      cardMessageId: input.originMessageId
    })
    const updatedCard = reRenderChannelCard(wizard)
    const added = nextIds.includes(entry.optionId)
    return {
      ok: true,
      toastType: 'info',
      toastText: added ? copy.toastSelected(entry.actionLabel) : copy.toastDeselected(entry.actionLabel),
      updatedCard
    }
  }

  if (entry.targetKind === 'inline_question_text') {
    wizard.awaitingTextInput = true
    await prompts.save({
      targetKey: entry.targetKey,
      channel: entry.channel,
      dmChatId: input.dmChatId,
      ownerUserId: entry.ownerUserId,
      state: wizard,
      cardMessageId: input.originMessageId
    })
    const updatedCard = reRenderChannelCard(wizard)
    return { ok: true, toastType: 'info', toastText: copy.toastReplyText, updatedCard }
  }

  if (entry.targetKind === 'inline_question') {
    wizard.answers[entry.questionId] = { optionIds: [entry.optionId] }
  }
  const curQ = wizard.questions[wizard.stepIndex]
  const curAns = curQ ? (wizard.answers[curQ.id] ?? { optionIds: [] }) : { optionIds: [] }
  if (
    entry.targetKind === 'inline_question_submit' &&
    curAns.optionIds.length === 0 &&
    !curAns.other?.trim()
  ) {
    return {
      ok: false,
      toastType: 'warning',
      toastText: copy.toastSelectAtLeastOne,
      updatedCard: reRenderChannelCard(wizard)
    }
  }

  if (wizard.stepIndex + 1 < wizard.questions.length) {
    wizard.stepIndex += 1
    const nextQ = wizard.questions[wizard.stepIndex]
    wizard.awaitingTextInput = Boolean(nextQ && nextQ.options.length === 0)
    await prompts.save({
      targetKey: entry.targetKey,
      channel: entry.channel,
      dmChatId: input.dmChatId,
      ownerUserId: entry.ownerUserId,
      state: wizard,
      cardMessageId: input.originMessageId
    })
    return {
      ok: true,
      toastType: 'info',
      toastText: copy.toastNextStep(wizard.stepIndex + 1, wizard.questions.length),
      updatedCard: reRenderChannelCard(wizard)
    }
  }

  const expectedScreenAskId = entry.screenAskId ?? wizard.screenAskId
  const submitted = await submitQuestionAnswersToHost({
    host,
    channel: entry.channel,
    sessionId: entry.sessionId,
    itemId: entry.itemId,
    ...(expectedScreenAskId ? { expectedScreenAskId } : {}),
    answers: buildQuestionAnswersArray(wizard)
  })
  if (!submitted.ok) {
    if (submitted.stale) {
      const msg = submitted.conflict409 ? copy.stalePromptConflict409 : copy.bannerResolvedDesktop
      await prompts.deleteTarget(entry.targetKey)
      const updated = await markResolved(entry.targetKey, msg, resolveOpts)
      return {
        ok: false,
        toastType: submitted.conflict409 ? 'warning' : 'info',
        toastText: msg,
        updatedCard: updated
      }
    }
    return {
      ok: false,
      toastType: 'error',
      toastText: submitted.message,
      updatedCard: reRenderChannelCard(wizard)
    }
  }
  await prompts.deleteTarget(entry.targetKey)
  const chosenCount = Object.values(wizard.answers).reduce(
    (sum, a) => sum + a.optionIds.length + (a.other ? 1 : 0),
    0
  )
  const banner = copy.bannerSubmittedCount(chosenCount, entry.channel)
  const updated = await markResolved(entry.targetKey, banner, resolveOpts)
  return { ok: true, toastType: 'success', toastText: banner, updatedCard: updated }
}
