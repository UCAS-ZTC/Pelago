// Localized UI formatters for SOP pipeline 0-token gate reason codes and legacy English strings.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineGateResult } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

function formatByGateReasonCode(
  t: Translate,
  code: string,
  params: Readonly<Record<string, string | number>> | undefined
): string | null {
  const p = params ?? {}
  switch (code) {
    case 'json_passed':
      return t('pelago.pipelines.gateReason.jsonPassed', 'JSON condition gate passed (0 tokens).')
    case 'json_missing_keys':
      return t('pelago.pipelines.gateReason.jsonMissingKeys', 'Missing required keys: {{keys}}', {
        keys: String(p.keys ?? '')
      })
    case 'json_failed':
      return t('pelago.pipelines.gateReason.jsonFailed', 'JSON condition evaluated to false.')
    case 'shell_skipped_dry_run':
      return t(
        'pelago.pipelines.gateReason.shellSkippedDryRun',
        'Dry-run eval mode: shell gate skipped (not executed).'
      )
    case 'shell_no_test_command':
      return t(
        'pelago.pipelines.gateReason.shellNoTestCommand',
        'No standard test command detected in workspace. Provide input.testCommand to run checks.'
      )
    case 'shell_override_forbidden':
      return t(
        'pelago.pipelines.gateReason.shellOverrideForbidden',
        'Custom test command override is only permitted on direct desktop owner runs.'
      )
    case 'shell_invalid_override':
      return t(
        'pelago.pipelines.gateReason.shellInvalidOverride',
        'Invalid custom test command: shell chaining, redirects, and variable expansions are blocked.'
      )
    case 'shell_passed':
      return t('pelago.pipelines.gateReason.shellPassed', 'Shell gate exited {{code}}.', {
        code: String(p.code ?? 0)
      })
    case 'shell_timed_out':
      return t('pelago.pipelines.gateReason.shellTimedOut', 'Shell gate timed out after {{ms}}ms.', {
        ms: String(p.ms ?? 0)
      })
    case 'shell_failed':
      return t(
        'pelago.pipelines.gateReason.shellFailed',
        'Shell gate exited {{code}} (expected {{expected}}): {{detail}}',
        {
          code: String(p.code ?? 'null'),
          expected: String(p.expected ?? 0),
          detail: String(p.detail ?? '')
        }
      )
    case 'awaiting_approval':
      return t('pelago.pipelines.gateReason.awaitingApproval', 'Awaiting human approval: {{title}}', {
        title: String(p.title ?? '')
      })
    case 'grounding_no_artifact':
      return t(
        'pelago.pipelines.gateReason.groundingNoArtifact',
        'No VerifiedArtifact produced for grounding check.'
      )
    case 'grounding_missing_artifacts':
      return t(
        'pelago.pipelines.gateReason.groundingMissingArtifacts',
        'Referenced VerifiedArtifacts missing or expired ({{found}}/{{total}} found).',
        { found: String(p.found ?? 0), total: String(p.total ?? 0) }
      )
    case 'grounding_summary_failed':
      return t(
        'pelago.pipelines.gateReason.groundingSummaryFailed',
        'Could not compute grounding verification summary.'
      )
    case 'grounding_passed':
      return t(
        'pelago.pipelines.gateReason.groundingPassed',
        'Passed · grounding rate {{pct}}% ({{grounded}}/{{total}} claims)',
        {
          pct: String(p.pct ?? 0),
          grounded: String(p.grounded ?? 0),
          total: String(p.total ?? 0)
        }
      )
    case 'grounding_failed':
      return t('pelago.pipelines.gateReason.groundingFailed', 'Grounding gate missed: {{detail}}', {
        detail: String(p.detail ?? '')
      })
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
  const shellTimeout = /^Shell gate timed out after (\d+)ms$/.exec(reason)
  if (shellTimeout) {
    return { code: 'shell_timed_out', params: { ms: shellTimeout[1]! } }
  }
  const shellFailed = /^Shell gate exited (\S+) \(expected (-?\d+)\): ([\s\S]*)$/.exec(reason)
  if (shellFailed) {
    return {
      code: 'shell_failed',
      params: { code: shellFailed[1]!, expected: shellFailed[2]!, detail: shellFailed[3]! }
    }
  }
  const shellPassed = /^Shell gate exited (-?\d+)$/.exec(reason)
  if (shellPassed) {
    return { code: 'shell_passed', params: { code: shellPassed[1]! } }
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
  const groundingPass = /^Passed · groundingRate (\d+)% \((\d+)\/(\d+) claims\)$/.exec(reason)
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
  t: Translate,
  gateResult: Pick<PelagoPipelineGateResult, 'reason' | 'reasonCode' | 'reasonParams' | 'decision' | 'decisionNote'>
): string {
  // Older rows may still carry the original awaiting_approval code.
  if (gateResult.reason === 'Human approval gate timed out.') {
    return t('pelago.pipelines.runError.approvalTimedOut', 'Human approval gate timed out.')
  }
  if (gateResult.decision) {
    const label = gateResult.decision === 'approved'
      ? t('pelago.pipelines.gateReason.approved', 'Approved')
      : t('pelago.pipelines.gateReason.rejected', 'Rejected')
    return gateResult.decisionNote ? `${label} · ${gateResult.decisionNote}` : label
  }
  if (gateResult.reasonCode) {
    const formatted = formatByGateReasonCode(t, gateResult.reasonCode, gateResult.reasonParams)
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
