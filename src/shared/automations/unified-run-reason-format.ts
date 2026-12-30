// Shared plain-language localizers for Unified Run History reasons & summaries (used in both main/CLI and renderer).
import {
  AUTOMATION_RUN_FAILURE_COPY,
  type AutomationRunFailureCode
} from './history/automation-run-failure-copy'
import {
  PELAGO_SYSTEM_NOTE_KEY,
  PELAGO_SYSTEM_NOTE_WORDS,
  readPelagoSystemNote
} from '../ztc-bots/pelago-system-note'

export type UnifiedRunTranslate = (
  key: string,
  defaultValue: string,
  params?: Record<string, string | number>
) => string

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

/** Localizes common workflow run error strings in main/CLI without leaking internal identifiers. */
export function formatPipelineErrorWithTranslate(
  t: UnifiedRunTranslate,
  errorMessage: string | null | undefined
): string | null {
  const trimmed = errorMessage?.trim()
  if (!trimmed) {
    return null
  }
  if (/^Canceled by owner\.?$/.test(trimmed)) {
    return t('pelago.pipelines.runError.canceledByOwner', 'Canceled by owner.')
  }
  if (trimmed === 'Pipeline run canceled.') {
    return t('pelago.pipelines.runError.runCanceled', 'Workflow run canceled.')
  }
  if (trimmed === 'Gate rejected by owner.') {
    return t('pelago.pipelines.runError.gateRejected', 'Approval rejected by owner.')
  }
  const gateRejected = /^Gate rejected: ([\s\S]+)$/.exec(trimmed)
  if (gateRejected) {
    return t('pelago.pipelines.runError.gateRejectedWithNote', 'Approval rejected: {{note}}', {
      note: gateRejected[1]!
    })
  }
  if (
    trimmed === 'Human approval gate timed out.' ||
    trimmed === 'Human approval gate timed out and the run has failed.'
  ) {
    return t('pelago.pipelines.runError.approvalTimedOut', 'Approval timed out.')
  }
  if (/^Paused by owner\.?$/.test(trimmed)) {
    return t('pelago.pipelines.runError.pausedByOwner', 'Paused by owner.')
  }
  if (trimmed === 'Host restarted while step was in flight.') {
    return t('pelago.pipelines.runError.hostRestarted', 'Host restarted while step was in flight.')
  }
  const gateFailed = /^Gate "([\s\S]+?)" failed: ([\s\S]+)$/.exec(trimmed)
  if (gateFailed) {
    return t('pelago.pipelines.runError.gateFailed', '"{{title}}" did not pass: {{reason}}', {
      title: gateFailed[1]!,
      reason: formatSystemNoteWithTranslate(t, gateFailed[2]!) ?? gateFailed[2]!
    })
  }
  const costCap = /^Pipeline cost \$([0-9.]+) reached maxTotalCostUsd \(\$([0-9.]+)\)\.$/.exec(trimmed)
  if (costCap) {
    return t('pelago.pipelines.runError.costCapExceeded', 'Workflow cost ${{cost}} reached cost cap (${{cap}}).', {
      cost: costCap[1]!,
      cap: costCap[2]!
    })
  }
  const maxDuration = /^Pipeline run exceeded maxDurationMs \((\d+)ms\)\.$/.exec(trimmed)
  if (maxDuration) {
    return t('pelago.pipelines.runError.maxDurationExceeded', 'Workflow run exceeded max duration ({{ms}}ms).', {
      ms: maxDuration[1]!
    })
  }
  const maxSteps = /^Pipeline run exceeded max step executions \((\d+)\)\.$/.exec(trimmed)
  if (maxSteps) {
    return t('pelago.pipelines.runError.maxStepsExceeded', 'Workflow run exceeded max step executions ({{max}}).', {
      max: maxSteps[1]!
    })
  }
  if (INTERNAL_REASON_CODE.test(trimmed)) {
    return formatPipelinePausedReasonWithTranslate(t, trimmed)
  }
  return formatSystemNoteWithTranslate(t, trimmed)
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
