// Words the errors of a workflow run for its owner; an unknown error stays as it is.
import { formatLocalizedGateReason } from './pelago-pipeline-gate-reason-messages'
import type { MessageTranslate } from './pelago-message-translate'
import { workflowCheckReason } from './pelago-pipeline-feedback-words'
import {
  PELAGO_SYSTEM_NOTE_KEY,
  PELAGO_SYSTEM_NOTE_WORDS,
  readPelagoSystemNote
} from './pelago-system-note'

function formatRunErrorInternal(t: MessageTranslate, errorMessage: string, depth: number): string {
  const trimmed = errorMessage.trim()
  if (!trimmed) {
    return errorMessage
  }
  const gateFailed = /^Gate "([\s\S]+?)" failed: ([\s\S]+)$/.exec(trimmed)
  if (gateFailed) {
    return t('pelago.pipelines.runError.gateFailed', '"{{title}}" did not pass: {{reason}}', {
      title: gateFailed[1]!,
      reason: formatLocalizedGateReason(t, { reason: gateFailed[2]! })
    })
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
  const costCap = /^Pipeline cost \$([0-9.]+) reached maxTotalCostUsd \(\$([0-9.]+)\)\.$/.exec(
    trimmed
  )
  if (costCap) {
    return t(
      'pelago.pipelines.runError.costCapExceeded',
      'Workflow cost ${{cost}} reached cost cap (${{cap}}).',
      { cost: costCap[1]!, cap: costCap[2]! }
    )
  }
  const maxDuration = /^Pipeline run exceeded maxDurationMs \((\d+)ms\)\.$/.exec(trimmed)
  if (maxDuration) {
    return t(
      'pelago.pipelines.runError.maxDurationExceeded',
      'Workflow run exceeded max duration ({{ms}}ms).',
      { ms: maxDuration[1]! }
    )
  }
  const maxSteps = /^Pipeline run exceeded max step executions \((\d+)\)\.$/.exec(trimmed)
  if (maxSteps) {
    return t(
      'pelago.pipelines.runError.maxStepsExceeded',
      'Workflow run exceeded max step executions ({{max}}).',
      { max: maxSteps[1]! }
    )
  }
  if (/^Canceled by owner\.?$/.test(trimmed)) {
    return t('pelago.pipelines.runError.canceledByOwner', 'Canceled by owner.')
  }
  if (trimmed === 'Pipeline run canceled.') {
    return t('pelago.pipelines.runError.runCanceled', 'Workflow run canceled.')
  }
  const parentCanceled = /^Parent pipeline canceled: ([\s\S]+)$/.exec(trimmed)
  if (parentCanceled) {
    const innerReason =
      depth < 3 ? formatRunErrorInternal(t, parentCanceled[1]!, depth + 1) : parentCanceled[1]!
    return t('pelago.pipelines.runError.parentCanceled', 'Parent workflow canceled: {{reason}}', {
      reason: innerReason
    })
  }
  if (/^Paused by owner\.?$/.test(trimmed)) {
    return t('pelago.pipelines.runError.pausedByOwner', 'Paused by owner.')
  }
  if (trimmed === 'Host restarted while step was in flight.') {
    return t(
      'pelago.pipelines.runError.hostRestarted',
      'Host restarted while step was in flight.'
    )
  }
  const stepTimedOut = /^Step "([\s\S]+?)" timed out: it was not finished after (\d+) minutes?\./.exec(trimmed)
  if (stepTimedOut) {
    return t(
      'pelago.pipelines.runError.stepTimedOut',
      'Step "{{title}}" was not finished after {{minutes}} minutes. The finished steps are kept, so the run can go on from this step.',
      { title: stepTimedOut[1]!, minutes: stepTimedOut[2]! }
    )
  }
  const loopExhausted = /^Loop "([\s\S]+?)" exhausted (\d+) iterations: ([\s\S]*)$/.exec(trimmed)
  if (loopExhausted) {
    const rawFeedback = loopExhausted[3]!.trim()
    const feedback = rawFeedback ? workflowCheckReason(rawFeedback, t) : ''
    return t(
      'pelago.pipelines.runError.loopExhausted',
      'Loop "{{title}}" exhausted {{max}} iterations: {{feedback}}',
      { title: loopExhausted[1]!, max: loopExhausted[2]!, feedback }
    )
  }
  const botNotFound = /^Step "([\s\S]+?)" target bot not found: ([\s\S]+)$/.exec(trimmed)
  if (botNotFound) {
    return t(
      'pelago.pipelines.runError.stepBotNotFound',
      'Step "{{title}}" target bot not found: {{target}}',
      { title: botNotFound[1]!, target: botNotFound[2]! }
    )
  }
  const botPaused = /^Step "([\s\S]+?)" cannot run because bot "([\s\S]+?)" is paused\.$/.exec(
    trimmed
  )
  if (botPaused) {
    return t(
      'pelago.pipelines.runError.stepBotPaused',
      'Step "{{title}}" cannot run because bot "{{bot}}" is paused.',
      { title: botPaused[1]!, bot: botPaused[2]! }
    )
  }
  const tierExceeded =
    /^Model "([\s\S]+?)" \(tier ([a-z]+)\) exceeds policy ceiling \(([a-z]+)\)\.$/.exec(trimmed)
  if (tierExceeded) {
    return t(
      'pelago.pipelines.runError.modelExceedsTierCeiling',
      'Model "{{model}}" (tier {{tier}}) exceeds policy ceiling ({{ceiling}}).',
      { model: tierExceeded[1]!, tier: tierExceeded[2]!, ceiling: tierExceeded[3]! }
    )
  }
  const sourceFileMissing =
    /^Source file not found or inaccessible: "([\s\S]+?)"\./.exec(trimmed) ??
    /ENOENT: no such file or directory,\s*(?:realpath|open|stat|lstat)\s+'([\s\S]+?)'/.exec(trimmed)
  if (sourceFileMissing) {
    return t(
      'pelago.artifacts.sourceFileNotFound',
      'Source file not found or inaccessible: {{path}}. Please check the file path.',
      { path: sourceFileMissing[1]! }
    )
  }
  const sourcePermissionDenied = /^Permission denied reading source file: "([\s\S]+?)"\./.exec(
    trimmed
  )
  if (sourcePermissionDenied) {
    return t(
      'pelago.artifacts.sourceFilePermissionDenied',
      'Permission denied reading source file: {{path}}.',
      { path: sourcePermissionDenied[1]! }
    )
  }
  const noModelInCeiling =
    /^No authorized, healthy model is available within tier ceiling "([a-z]+)"( \(budget locked to economy\))?\./.exec(
      trimmed
    )
  if (noModelInCeiling) {
    return noModelInCeiling[2]
      ? t(
          'pelago.pipelines.runError.noModelInTierCeilingBudgetLocked',
          'No healthy model you allow is available within the limit "{{ceiling}}", because the budget now allows only the economy tier. Check the model levels in Model Routing Center.',
          { ceiling: noModelInCeiling[1]! }
        )
      : t(
          'pelago.pipelines.runError.noModelInTierCeiling',
          'No healthy model you allow is available within the limit "{{ceiling}}". Check the model levels in Model Routing Center.',
          { ceiling: noModelInCeiling[1]! }
        )
  }
  const note = readPelagoSystemNote(trimmed)
  return note
    ? t(`${PELAGO_SYSTEM_NOTE_KEY}.${note.id}`, PELAGO_SYSTEM_NOTE_WORDS[note.id][0], note.params)
    : errorMessage
}

/** Localizes common backend pipeline run/step error strings while preserving custom/unknown errors verbatim. */
export function formatLocalizedPipelineRunError(t: MessageTranslate, errorMessage: string): string {
  return formatRunErrorInternal(t, errorMessage, 0)
}
