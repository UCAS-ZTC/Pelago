// Shared plain-language localizers for Unified Run History reasons & summaries (used in both main/CLI and renderer).
import {
  AUTOMATION_RUN_FAILURE_COPY,
  type AutomationRunFailureCode
} from './history/automation-run-failure-copy'
import type { MessageTranslate } from '../ztc-bots/pelago-message-translate'
import { formatLocalizedPipelineRunError } from '../ztc-bots/pelago-pipeline-run-error-messages'
import {
  PELAGO_SYSTEM_NOTE_KEY,
  PELAGO_SYSTEM_NOTE_WORDS,
  readPelagoSystemNote
} from '../ztc-bots/pelago-system-note'

export type UnifiedRunTranslate = MessageTranslate

const BLOCKED_AGENT_ERROR = /^Automation agent is blocked: ([a-z0-9-]+)\.?$/
const INTERNAL_REASON_CODE = /^[a-z]+(?:_[a-z]+)+$/

function isKnownAutomationFailureCode(code: unknown): code is AutomationRunFailureCode {
  return typeof code === 'string' && Object.hasOwn(AUTOMATION_RUN_FAILURE_COPY, code)
}

/** Localizes Pelago delegation/system notes (`reasoning_only_empty_response`, stalled, noReason, etc.). */
export function formatSystemNoteWithTranslate(
  t: UnifiedRunTranslate,
  message: string | null | undefined
): string | null {
  if (!message) {
    return null
  }
  const trimmed = message.trim()
  if (!trimmed) {
    return null
  }
  const note = readPelagoSystemNote(trimmed)
  if (!note) {
    return trimmed
  }
  const { reason } = note.params
  const translatedReason =
    reason === undefined ? undefined : (formatSystemNoteWithTranslate(t, reason) ?? reason)
  return t(`${PELAGO_SYSTEM_NOTE_KEY}.${note.id}`, PELAGO_SYSTEM_NOTE_WORDS[note.id][0], {
    ...note.params,
    ...(translatedReason === undefined ? {} : { reason: translatedReason })
  })
}

function blockedAgentReason(t: UnifiedRunTranslate, reason: string): string {
  const kind = reason.replace(/^(agent|codex)-/, '')
  switch (kind) {
    case 'trust-workspace':
      return t('automations.runFailures.blocked.trustWorkspace', 'The agent is waiting for you to trust this folder.')
    case 'update-prompt':
      return t('automations.runFailures.blocked.update', 'The agent is waiting for you to answer an update prompt.')
    case 'cwd-prompt':
      return t('automations.runFailures.blocked.folder', 'The agent is asking which folder to work in.')
    case 'model-migration-prompt':
      return t('automations.runFailures.blocked.model', 'The agent is asking you to choose a model.')
    case 'hooks-review-prompt':
      return t('automations.runFailures.hooksReviewBlocked', AUTOMATION_RUN_FAILURE_COPY.hooksReviewBlocked)
    case 'approval-prompt':
      return t('automations.runFailures.blocked.approval', 'The agent is waiting for you to approve an action.')
    case 'sign-in-prompt':
      return t('automations.runFailures.blocked.signIn', 'The agent is waiting for you to sign in.')
    default:
      return t('automations.runFailures.blocked.prompt', 'The agent stopped at a prompt that needs your answer.')
  }
}

/** Localizes an AutomationRun failure/skip reason using its errorCode or system note patterns. */
export function formatAutomationReasonWithTranslate(
  t: UnifiedRunTranslate,
  run: { error?: string | null; errorCode?: string; errorParams?: Record<string, string | number> }
): string | null {
  if (isKnownAutomationFailureCode(run.errorCode)) {
    return t(
      `automations.runFailures.${run.errorCode}`,
      AUTOMATION_RUN_FAILURE_COPY[run.errorCode],
      run.errorParams
    )
  }
  const raw = run.error?.trim()
  if (!raw) {
    return null
  }
  const blocked = BLOCKED_AGENT_ERROR.exec(raw)
  if (blocked) {
    return blockedAgentReason(t, blocked[1]!)
  }
  return formatSystemNoteWithTranslate(t, raw)
}

/** Maps internal workflow `pausedReason` enum codes (`gate_escalated`, `human_approval`, etc.) to plain language. */
export function formatPipelinePausedReasonWithTranslate(
  t: UnifiedRunTranslate,
  pausedReason: string | null | undefined
): string {
  switch (pausedReason) {
    case 'gate_escalated':
      return t(
        'automations.unifiedRuns.pausedReason.gateEscalated',
        'A check did not pass and needs your decision.'
      )
    case 'human_approval':
      return t(
        'automations.unifiedRuns.pausedReason.humanApproval',
        'Waiting for your approval.'
      )
    case 'owner_paused':
      return t('automations.unifiedRuns.pausedReason.ownerPaused', 'Paused by you.')
    case 'interrupted':
      return t(
        'automations.unifiedRuns.pausedReason.interrupted',
        'Interrupted before finishing.'
      )
    default:
      if (pausedReason && !INTERNAL_REASON_CODE.test(pausedReason.trim())) {
        return formatSystemNoteWithTranslate(t, pausedReason) ?? pausedReason
      }
      return t(
        'automations.unifiedRuns.pausedReason.default',
        'Waiting for your decision.'
      )
  }
}

/** Localizes the error of a workflow run without leaking internal identifiers. */
export function formatPipelineErrorWithTranslate(
  t: UnifiedRunTranslate,
  errorMessage: string | null | undefined
): string | null {
  const trimmed = errorMessage?.trim()
  if (!trimmed) {
    return null
  }
  if (INTERNAL_REASON_CODE.test(trimmed)) {
    return formatPipelinePausedReasonWithTranslate(t, trimmed)
  }
  const worded = formatLocalizedPipelineRunError(t, trimmed)
  return worded === trimmed ? formatSystemNoteWithTranslate(t, trimmed) : worded
}

/** Localizes `ztc-events` dispatch summary strings, replacing internal session/run IDs with plain wording. */
export function formatEventDispatchSummaryWithTranslate(
  t: UnifiedRunTranslate,
  summary: string | null | undefined
): string | null {
  const trimmed = summary?.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed === 'emergency_stop') {
    return t('ztc.events.did.emergencyStop', 'Skipped because all automatic runs were stopped.')
  }
  if (trimmed === 'own_failure') {
    return t(
      'ztc.events.did.ownFailure',
      'This employee had the problem, so they were not asked to look into it.'
    )
  }
  if (trimmed === 'cycle_detected') {
    return t('ztc.events.did.alreadyDone', 'This rule already ran for the same event.')
  }
  const cooldown = /^cooldown_active \((\d+)ms\)/.exec(trimmed)
  if (cooldown) {
    return t(
      'ztc.events.did.justDone',
      'This rule ran less than {{seconds}} seconds ago, so it did nothing this time. To run it anyway, choose Run again.',
      { seconds: Math.round(Number(cooldown[1]) / 1000) }
    )
  }
  if (trimmed.startsWith('max_depth_exceeded')) {
    return t('ztc.events.did.tooManySteps', 'Too many rules started each other, so Pelago stopped here.')
  }
  const newChat = /^Started chat \S+ for bot ([\s\S]+)$/.exec(trimmed)
  if (newChat) {
    return t('ztc.events.did.newChat', 'Started a new chat with {{name}}.', { name: newChat[1]! })
  }
  const sentChat = /^Sent to ([\s\S]+) chat \(\S+\)$/.exec(trimmed)
  if (sentChat) {
    return t('ztc.events.did.sent', 'Sent to the chat of {{name}}.', { name: sentChat[1]! })
  }
  if (trimmed.startsWith('Triggered automation ')) {
    return t('ztc.events.did.automation', 'The scheduled task was started.')
  }
  if (trimmed.startsWith('Started pipeline "')) {
    return t('ztc.events.did.pipeline', 'The workflow was started.')
  }
  if (trimmed.startsWith('Patched card "')) {
    return t('ztc.events.did.chart', 'The chart has the new figure.')
  }
  if (trimmed.startsWith('Upserted card "')) {
    return t('ztc.events.did.card', 'The card is up to date.')
  }
  if (trimmed.startsWith('Emitted chained event "')) {
    return t('ztc.events.did.event', 'A new event was sent.')
  }
  const cmdOut = /^Command exited 0 \(([\s\S]*)\)$/.exec(trimmed)
  if (cmdOut) {
    return cmdOut[1]
      ? t('ztc.events.did.commandOutput', 'The command finished: {{output}}', { output: cmdOut[1] })
      : t('ztc.events.did.command', 'The command finished.')
  }
  return formatSystemNoteWithTranslate(t, trimmed)
}

/** Localizes `ztc-events` dispatch errors without leaking raw internal codes or IDs. */
export function formatEventDispatchErrorWithTranslate(
  t: UnifiedRunTranslate,
  error: string | null | undefined
): string | null {
  const trimmed = error?.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.startsWith('Automation not found')) {
    return t('ztc.events.did.taskGone', 'That scheduled task is no longer here. Choose another one in the rule.')
  }
  if (trimmed.startsWith('Pipeline not found')) {
    return t('ztc.events.did.workflowGone', 'That workflow is no longer here. Choose another one in the rule.')
  }
  if (/^Card "[\s\S]+" has no chart yet\./.test(trimmed)) {
    return t('ztc.events.did.noChart', 'That card has no chart yet. Ask an employee to add one, or choose another card in the rule.')
  }
  if (trimmed.startsWith('Target bot not found: ')) {
    return t('ztc.events.did.employeeGone', 'That employee is no longer here. Choose another one in the rule.')
  }
  const botPaused = /^Target bot "([\s\S]+)" is paused\.$/.exec(trimmed)
  if (botPaused) {
    return t('ztc.events.did.employeePaused', '{{name}} is paused and was not asked.', {
      name: botPaused[1]!
    })
  }
  return formatSystemNoteWithTranslate(t, trimmed)
}
