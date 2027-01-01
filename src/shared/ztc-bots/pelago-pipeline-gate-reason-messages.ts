// Localized UI formatters for SOP pipeline 0-token gate reason codes and legacy English strings.
import type { PelagoPipelineGateResult } from './pelago-pipeline-contract'
import type { MessageTranslate } from './pelago-message-translate'
import { checkedFieldWords, failedConditionsWords } from './pelago-pipeline-condition-words'
import { groundingFailureWords } from './pelago-pipeline-source-check-words'

type GateReason = Pick<
  PelagoPipelineGateResult,
  'reason' | 'reasonCode' | 'reasonParams' | 'failedConditions' | 'decision' | 'decisionNote'
>

function formatByGateReasonCode(
  t: MessageTranslate,
  code: string,
  params: Readonly<Record<string, string | number>> | undefined,
  failedConditions?: GateReason['failedConditions']
): string | null {
  const p = params ?? {}
  switch (code) {
    case 'json_passed':
      return t('pelago.pipelines.gateReason.jsonPassed', 'Check passed.')
    case 'json_missing_keys':
      return t('pelago.pipelines.gateReason.jsonMissingKeys', 'Missing in the result: {{keys}}', {
        keys: String(p.keys ?? '')
          .split(', ')
          .map((key) => checkedFieldWords(t, key))
          .join(', ')
      })
    case 'json_failed':
      if (failedConditions?.length) {
        return t(
          'pelago.pipelines.gateReason.jsonFailedWhy',
          'The result did not meet the conditions: {{detail}}',
          { detail: failedConditionsWords(t, failedConditions) }
        )
      }
      return t('pelago.pipelines.gateReason.jsonFailed', 'The result did not meet the conditions.')
    case 'shell_skipped_dry_run':
      return t(
        'pelago.pipelines.gateReason.shellSkippedDryRun',
        'Dry-run test: check command was skipped (not run).'
      )
    case 'shell_no_test_command':
      return t(
        'pelago.pipelines.gateReason.shellNoTestCommand',
        'No test command was found in this workspace. Enter one when you start the workflow.'
      )
    case 'shell_override_forbidden':
      return t(
        'pelago.pipelines.gateReason.shellOverrideForbidden',
        'A test command of your own is only used in runs you start yourself on this computer.'
      )
    case 'shell_invalid_override':
      return t(
        'pelago.pipelines.gateReason.shellInvalidOverride',
        'This test command cannot be used: it must be one single command, without redirects or variables.'
      )
    case 'shell_passed':
      return t('pelago.pipelines.gateReason.shellPassed', 'Check command passed.')
    case 'shell_timed_out':
      return t(
        'pelago.pipelines.gateReason.shellTimedOut',
        'The check command was stopped: it was not finished after {{seconds}} s.',
        { seconds: Math.max(1, Math.round(Number(p.ms ?? 0) / 1_000)) }
      )
    case 'shell_failed': {
      if (p.code === 'null') {
        return t(
          'pelago.pipelines.gateReason.shellNotRun',
          'The check command could not be run.'
        )
      }
      const detail = String(p.detail ?? '').trim()
      if (!detail) {
        return t('pelago.pipelines.gateReason.shellFailedPlain', 'Check command failed.')
      }
      return t('pelago.pipelines.gateReason.shellFailed', 'Check command failed: {{detail}}', {
        detail
      })
    }
    case 'awaiting_approval':
      return t('pelago.pipelines.gateReason.awaitingApproval', 'Awaiting human approval: {{title}}', {
        title: String(p.title ?? '')
      })
    case 'grounding_no_artifact':
      return t(
        'pelago.pipelines.gateReason.groundingNoArtifact',
        'There is nothing whose source could be checked.'
      )
    case 'grounding_missing_artifacts':
      return t(
        'pelago.pipelines.gateReason.groundingMissingArtifacts',
        'The results to check are missing or have expired ({{found}}/{{total}} found).',
        { found: String(p.found ?? 0), total: String(p.total ?? 0) }
      )
    case 'grounding_summary_failed':
      return t(
        'pelago.pipelines.gateReason.groundingSummaryFailed',
        'Could not count the source check results.'
      )
    case 'grounding_passed':
      return t(
        'pelago.pipelines.gateReason.groundingPassed',
        'Passed \u00b7 sources found for {{grounded}} of {{total}} ({{pct}}%)',
        {
          pct: String(p.pct ?? 0),
          grounded: String(p.grounded ?? 0),
          total: String(p.total ?? 0)
        }
      )
    case 'grounding_failed': {
      const detail = groundingFailureWords(t, String(p.detail ?? ''), p)
      return detail
        ? t('pelago.pipelines.gateReason.groundingFailed', 'Source check did not pass: {{detail}}', {
            detail
          })
        : t('pelago.pipelines.gateReason.groundingFailedPlain', 'Source check did not pass.')
    }
    default:
      return null
  }
}

function inferLegacyGateReason(
  reason: string
): { code: string; params?: Record<string, string | number> } | null {
  if (reason === 'JSON condition gate passed (0 tokens).') {
    return { code: 'json_passed' }
  }
  if (reason === 'JSON condition evaluated to false.') {
    return { code: 'json_failed' }
  }
  if (reason.startsWith('Missing required keys: ')) {
    return { code: 'json_missing_keys', params: { keys: reason.slice('Missing required keys: '.length) } }
  }
  if (reason === 'Dry-run eval mode: shell gate skipped (not executed).') {
    return { code: 'shell_skipped_dry_run' }
  }
  const shellTimeout = /^Shell gate (?:"[\s\S]*" )?timed out after (\d+)ms$/.exec(reason)
  if (shellTimeout) {
    return { code: 'shell_timed_out', params: { ms: shellTimeout[1]! } }
  }
  const shellFailed =
    /^Shell gate (?:"[\s\S]*?" )?exited (\S+) \(expected (-?\d+)\)(?::\s*([\s\S]*))?$/.exec(reason)
  if (shellFailed) {
    return {
      code: 'shell_failed',
      params: { code: shellFailed[1]!, expected: shellFailed[2]!, detail: shellFailed[3] ?? '' }
    }
  }
  const shellPassed = /^Shell gate (?:"[\s\S]*" )?exited (-?\d+)$/.exec(reason)
  if (shellPassed) {
    return { code: 'shell_passed', params: { code: shellPassed[1]! } }
  }
  if (reason.startsWith('No standard test runner detected')) {
    return { code: 'shell_no_test_command' }
  }
  if (reason.startsWith('Custom test command override (')) {
    return { code: 'shell_override_forbidden' }
  }
  if (/^(?:Invalid|Refusing) custom test command /.test(reason)) {
    return { code: 'shell_invalid_override' }
  }
  if (reason.startsWith('Awaiting human approval: ')) {
    return {
      code: 'awaiting_approval',
      params: { title: reason.slice('Awaiting human approval: '.length) }
    }
  }
  if (reason === 'No VerifiedArtifact produced for grounding check.') {
    return { code: 'grounding_no_artifact' }
  }
  const missingArts =
    /^Referenced VerifiedArtifacts missing or expired \((\d+)\/(\d+) found\)\.$/.exec(reason)
  if (missingArts) {
    return {
      code: 'grounding_missing_artifacts',
      params: { found: missingArts[1]!, total: missingArts[2]! }
    }
  }
  if (reason === 'Could not compute grounding verification summary.') {
    return { code: 'grounding_summary_failed' }
  }
  const groundingPass = /^Passed \u00b7 groundingRate (\d+)% \((\d+)\/(\d+) claims\)$/.exec(reason)
  if (groundingPass) {
    return {
      code: 'grounding_passed',
      params: { pct: groundingPass[1]!, grounded: groundingPass[2]!, total: groundingPass[3]! }
    }
  }
  if (reason.startsWith('Grounding gate missed: ')) {
    return {
      code: 'grounding_failed',
      params: { detail: reason.slice('Grounding gate missed: '.length) }
    }
  }
  return null
}

/** Localizes both structured `reasonCode` gate results and legacy persisted English gate reason strings. */
export function formatLocalizedGateReason(
  t: MessageTranslate,
  gateResult: GateReason
): string {
  // Older rows may still carry the original awaiting_approval code.
  if (gateResult.reason === 'Human approval gate timed out.') {
    return t('pelago.pipelines.runError.approvalTimedOut', 'Approval timed out.')
  }
  if (gateResult.decision) {
    const label = gateResult.decision === 'approved'
      ? t('pelago.pipelines.gateReason.approved', 'Approved')
      : t('pelago.pipelines.gateReason.rejected', 'Rejected')
    return gateResult.decisionNote ? `${label} \u00b7 ${gateResult.decisionNote}` : label
  }
  if (gateResult.reasonCode) {
    const formatted = formatByGateReasonCode(
      t,
      gateResult.reasonCode,
      gateResult.reasonParams,
      gateResult.failedConditions
    )
    if (formatted !== null) {
      return formatted
    }
  }
  const inferred = inferLegacyGateReason(gateResult.reason)
  if (inferred) {
    const formatted = formatByGateReasonCode(t, inferred.code, inferred.params)
    if (formatted !== null) {
      return formatted
    }
  }
  return gateResult.reason
}
