// Pure Markdown/JSON SOP run report formatters and safe browser download helper.
import type { Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  formatLocalizedGateReason,
  formatLocalizedPipelineRunError
} from './pelago-pipeline-localized-messages'
import { quotedFactsWords } from './pelago-quoted-facts-words'

const EXPORT_BLOB_REVOKE_DELAY_MS = 60_000
const UNSAFE_FILENAME_CHARS_RE = /[<>:"/\\|?*\p{Cc}\s]+/gu
const EDGE_FILENAME_TRIM_RE = /^[-.]+|[-.]+$/g
const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function safeReportFilename(name: string, runId: string, ext: 'md' | 'json'): string {
  const cleaned = name
    .normalize('NFC')
    .replace(UNSAFE_FILENAME_CHARS_RE, '-')
    .replace(/-{2,}/g, '-')
    .replace(EDGE_FILENAME_TRIM_RE, '')
  const trimmedSlug = Array.from(cleaned).slice(0, 48).join('').replace(EDGE_FILENAME_TRIM_RE, '')
  const slug =
    trimmedSlug && /[\p{L}\p{N}]/u.test(trimmedSlug) && !WINDOWS_RESERVED_BASENAME_RE.test(trimmedSlug)
      ? trimmedSlug
      : 'pipeline'
  const safeRunId = runId.replace(/[^a-z0-9_-]/gi, '').slice(0, 64) || 'run'
  return `pelago-${slug}-${safeRunId}.${ext}`
}

// Older clients could cancel a run without closing its waiting approval.
// Keep raw step records for JSON exports and the underlying audit trail.
export function stepsForRunDisplay(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
): readonly PelagoPipelineStepExecution[] {
  if (run.status !== 'canceled') {
    return steps
  }
  return steps.map((step) =>
    step.nodeKind === 'gate_step' && step.status === 'input-required'
      ? { ...step, status: 'canceled', finishedAt: run.settledAt, errorMessage: run.errorMessage }
      : step
  )
}

export function formatStepOutputText(step: PelagoPipelineStepExecution): string | null {
  if (step.nodeKind === 'gate_step' && step.status === 'canceled') {
    return null
  }
  if (step.gateResult?.decision) {
    const { passed, reason, decisionNote, capturedJson } = step.gateResult
    const hasCapturedObject = Boolean(
      capturedJson && typeof capturedJson === 'object' && !Array.isArray(capturedJson)
    )
    if (!hasCapturedObject) {
      return JSON.stringify(
        { ...step.output, passed, reason, ...(decisionNote ? { decisionNote } : {}) },
        null,
        2
      )
    }
  }
  if (!step.output) {
    return null
  }
  if (typeof step.output.summary === 'string' && step.output.summary.trim().length > 0) {
    return step.output.summary
  }
  try {
    return JSON.stringify(step.output, null, 2)
  } catch {
    return null
  }
}

/** With `t`, reasons and results are said in the words of the window; the JSON export keeps the raw record. */
export function formatPipelineRunReportMarkdown(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[],
  bots: readonly Bot[],
  t?: Translate
): string {
  const errorWords = (error: string): string => (t ? formatLocalizedPipelineRunError(t, error) : error)
  const botById = new Map(bots.map((b) => [b.id, b.name]))
  const lines: string[] = [
    `# ${run.pipelineName}`,
    '',
    `- **Run ID**: \`${run.runId}\``,
    `- **Status**: \`${run.status}\``,
    `- **Total Cost**: \`$${run.totalCostUsd.toFixed(4)}\``,
    `- **Created**: ${new Date(run.createdAt).toISOString()}`
  ]
  if (run.settledAt) {
    lines.push(`- **Settled**: ${new Date(run.settledAt).toISOString()}`)
  }
  if (run.errorMessage) {
    lines.push(`- **Error**: ${errorWords(run.errorMessage)}`)
  }
  if (Object.keys(run.input).length > 0) {
    lines.push('', '## Inputs', '', '```json', JSON.stringify(run.input, null, 2), '```')
  }
  lines.push('', '## Steps', '')
  for (const step of stepsForRunDisplay(run, steps)) {
    const botLabel = step.botId ? (botById.get(step.botId) ?? step.botId) : null
    const usagePart = step.usage
      ? ` · tokens: ${step.usage.inputTokens} in / ${step.usage.outputTokens} out${step.usage.cachedTokens ? ` (${step.usage.cachedTokens} cached)` : ''}`
      : ''
    lines.push(
      `### ${step.nodeTitle} (\`${step.status}\`, iter ${step.iteration})`,
      '',
      `- Mode: \`${step.executionMode}\`${botLabel ? ` · Bot: ${botLabel}` : ''}${step.modelUsed ? ` · Model: \`${step.modelUsed}\`` : ''} · Cost: \`$${step.costUsd.toFixed(4)}\`${usagePart}`
    )
    if (step.gateResult && step.status !== 'canceled') {
      const outcome = step.status === 'input-required' ? 'PENDING'
        : step.gateResult.simulated || step.gateResult.skipped ? 'SKIPPED'
          : step.gateResult.decision === 'approved' ? 'APPROVED'
            : step.gateResult.decision === 'rejected' ? 'REJECTED'
              : step.gateResult.passed ? 'PASS' : 'FAIL'
      const reasonText = t
        ? formatLocalizedGateReason(t, step.gateResult)
        : step.gateResult.decision
          ? `${step.gateResult.decision === 'approved' ? 'Approved' : 'Rejected'}${step.gateResult.decisionNote ? ` · ${step.gateResult.decisionNote}` : ''}`
          : step.gateResult.reason
      lines.push(
        `- Gate (\`${step.gateResult.gateKind}\`): **${outcome}** — ${reasonText}`
      )
    }
    if (step.artifactIds.length > 0) {
      lines.push(`- Verified Artifacts: ${step.artifactIds.map((id) => `\`${id}\``).join(', ')}`)
    }
    // The line above already says what a check found; its raw record would repeat it in machine words.
    const saidAbove = Boolean(t && step.gateResult && !step.gateResult.capturedJson)
    const outputText = saidAbove ? null : formatStepOutputText(step)
    if (outputText) {
      lines.push('', t ? quotedFactsWords(outputText, t) : outputText)
    }
    if (step.errorMessage && !saidAbove) {
      lines.push('', `> Error: ${errorWords(step.errorMessage)}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

export function formatPipelineRunReportJson(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      run,
      steps
    },
    null,
    2
  )
}

export function downloadPipelineRunReport(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[],
  bots: readonly Bot[],
  format: 'md' | 'json',
  t?: Translate
): string {
  const content =
    format === 'md'
      ? formatPipelineRunReportMarkdown(run, steps, bots, t)
      : formatPipelineRunReportJson(run, steps)
  const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8'
  const filename = safeReportFilename(run.pipelineName, run.runId, format)
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), EXPORT_BLOB_REVOKE_DELAY_MS)
  return filename
}
