// Types and pure formatting helpers for Pelago Direct foreground-to-background task promotion.
import { mergeOrderedNames } from '../../shared/pelago-tools'
import { untrustedContent } from '../../shared/quoted-text-fence'
import { cardPromotableToolNames, TOOL_CARD_BY_NAME } from '../pelago-tools'
import type { CommandLife } from './pelago-direct-command-life'
import { boundUtf8HeadTail, scrubDirectToolText } from './pelago-direct-output-sanitizer'

export const MAX_PROMOTED_JOBS_PER_SESSION = 32
export const MAX_PROMOTED_JOB_OUTPUT_BYTES = 64 * 1024
export const MAX_PROMOTED_JOB_MODEL_INJECT_BYTES = 16 * 1024
const MAX_PROMOTED_JOB_LABEL_CHARS = 120

export const HANDWRITTEN_PROMOTABLE_DIRECT_TOOLS = ['run_shell'] as const

const PROMOTABLE_DIRECT_TOOLS: ReadonlySet<string> = new Set(
  mergeOrderedNames({
    tableName: 'PROMOTABLE_DIRECT_TOOLS',
    generated: cardPromotableToolNames(),
    handwritten: HANDWRITTEN_PROMOTABLE_DIRECT_TOOLS,
    insertBefore: {
      a2a_delegate: 'delegation_dispatch',
      delegation_dispatch: 'code_task_start',
      code_task_start: 'pipeline_run',
      pipeline_run: 'teammate_send',
      teammate_send: 'web_fetch',
      web_fetch: 'web_search',
      web_search: 'vault_http_request',
      vault_http_request: 'server_run',
      server_run: 'server_copy',
      server_copy: 'extract_grounded'
    }
  })
)

export type PromotedBackgroundJobStatus = 'running' | 'completed' | 'failed'

export type PromotedBackgroundJob = {
  readonly jobId: string
  readonly sessionId: string
  readonly toolName: string
  readonly callId: string
  readonly label: string
  readonly startedAt: number
  readonly promotedAt: number
  status: PromotedBackgroundJobStatus
  completedAt?: number
  output: string
  isError?: boolean
  errorMessage?: string
  untrustedSourceLabel?: string
  completionNotified: boolean
  /** It was started to stay, such as a web server. */
  readonly staysOn?: boolean
  readonly life?: CommandLife
  readonly abort: (reason?: string) => void
}

export type PromotedBackgroundJobSnapshot = Omit<PromotedBackgroundJob, 'abort'>

export type PromotedBackgroundJobEvent = {
  /** `taken`: a turn has just read how it ended. */
  readonly type: 'promoted' | 'completed' | 'failed' | 'cancelled' | 'taken'
  readonly job: PromotedBackgroundJobSnapshot
}

export type PromotedToolSettlement = {
  readonly text: string
  readonly isError: boolean
  readonly untrustedSourceLabel?: string
}

export type PromotableRunOutcome<TResult> =
  | { readonly promoted: false; readonly value: TResult }
  | { readonly promoted: true; readonly job: PromotedBackgroundJobSnapshot }

export function isPromotableDirectTool(toolName: string): boolean {
  return toolName.startsWith('mcp__') || PROMOTABLE_DIRECT_TOOLS.has(toolName)
}

function sanitizeLabelText(raw: string, secrets: readonly string[]): string {
  const scrubbed = scrubDirectToolText(raw, secrets)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (scrubbed.length <= MAX_PROMOTED_JOB_LABEL_CHARS) {
    return scrubbed
  }
  return `${scrubbed.slice(0, MAX_PROMOTED_JOB_LABEL_CHARS - 3)}...`
}

export function buildPromotedJobLabel(
  toolName: string,
  args: Record<string, unknown>,
  secrets: readonly string[]
): string {
  const pickStr = (...keys: readonly string[]): string => {
    for (const key of keys) {
      const value = args[key]
      if (typeof value === 'string' && value.trim()) {
        return value.trim()
      }
    }
    return ''
  }
  const labelMode = TOOL_CARD_BY_NAME.get(toolName)?.backgroundPromotion.labelMode
  const detail =
    labelMode === 'command' || toolName === 'run_shell'
      ? pickStr('command')
      : labelMode === 'a2a_delegate'
        ? `${pickStr('peer_id')}: ${pickStr('prompt')}`.replace(/^:\s*/, '')
        : labelMode === 'delegation_dispatch'
          ? `${pickStr('to_bot')}: ${pickStr('title')}`.replace(/^:\s*/, '')
          : pickStr('title', 'url', 'query', 'file_path', 'path', 'pipeline_id', 'to_bot')
  const cleanDetail = detail ? sanitizeLabelText(detail, secrets) : ''
  return cleanDetail ? `${toolName}(${cleanDetail})` : toolName
}

export function formatPromotedToolResult(job: PromotedBackgroundJobSnapshot): string {
  return JSON.stringify(
    {
      status: 'promoted_to_background',
      jobId: job.jobId,
      toolName: job.toolName,
      label: job.label,
      startedAt: job.startedAt,
      promotedAt: job.promotedAt,
      message:
        `Tool "${job.toolName}" was seamlessly promoted to background job "${job.jobId}" because the user sent a new steering instruction. ` +
        'The job continues running in the background and its scrubbed result will be delivered automatically when it finishes, also after this turn; the work it is for is not finished before that. ' +
        "Respond to the user's new steering instruction immediately."
    },
    null,
    2
  )
}

export function formatPromotedToolRowSummary(job: PromotedBackgroundJobSnapshot): string {
  return `Promoted to background job ${job.jobId} (${job.label}) while handling your new steering message.`
}

export function formatDurationSeconds(startedAt: number, endedAt: number): string {
  const secs = Math.max(0, (endedAt - startedAt) / 1000)
  return secs < 10 ? `${secs.toFixed(1)}s` : `${Math.round(secs)}s`
}

/** Formats newly completed promoted background jobs for safe injection into model context. */
export function formatCompletedJobsForModelContext(
  jobs: readonly PromotedBackgroundJobSnapshot[]
): string {
  if (jobs.length === 0) {
    return ''
  }
  return jobs
    .map((job) => {
      const elapsed = formatDurationSeconds(job.startedAt, job.completedAt ?? Date.now())
      const bounded = boundUtf8HeadTail(
        job.output || '(no output)',
        MAX_PROMOTED_JOB_MODEL_INJECT_BYTES
      ).text
      const renderedBody = job.untrustedSourceLabel
        ? untrustedContent(job.untrustedSourceLabel, bounded.replace(/>{32,}/g, '>>>'))
        : bounded
      return [
        `[Background Job ${job.status === 'completed' ? 'Completed' : 'Failed'}: ${job.jobId}]`,
        `Tool: ${job.label}`,
        `Status: ${job.status} (${elapsed})`,
        'Output:',
        renderedBody
      ].join('\n')
    })
    .join('\n\n')
}

export function formatRunningJobsSummary(
  jobs: readonly PromotedBackgroundJobSnapshot[],
  now = Date.now()
): string | null {
  const running = jobs.filter((j) => j.status === 'running')
  if (running.length === 0) {
    return null
  }
  const entries = running.map(
    (j) => `${j.jobId} (${j.label}, running ${formatDurationSeconds(j.startedAt, now)})`
  )
  return `[Active Background Jobs: ${entries.join('; ')}]`
}

export function snapshotPromotedJob(job: PromotedBackgroundJob): PromotedBackgroundJobSnapshot {
  const { abort: _abort, ...rest } = job
  return { ...rest }
}

/** Applies final scrubbed settlement fields to a still-running job; returns true if transitioned. */
export function applyPromotedJobSettlement(
  job: PromotedBackgroundJob,
  result: PromotedToolSettlement | null,
  error: unknown,
  secrets: readonly string[]
): boolean {
  if (job.status !== 'running') {
    return false
  }
  const rawText =
    result !== null
      ? result.text
      : error instanceof Error
        ? error.message
        : 'Background tool execution failed.'
  const scrubbed = boundUtf8HeadTail(
    scrubDirectToolText(rawText, secrets),
    MAX_PROMOTED_JOB_OUTPUT_BYTES
  ).text
  if (result?.untrustedSourceLabel) {
    job.untrustedSourceLabel = scrubDirectToolText(result.untrustedSourceLabel, secrets)
  }
  const safeOutput = job.untrustedSourceLabel ? scrubbed.replace(/>{32,}/g, '>>>') : scrubbed
  const isErr = result ? result.isError : true
  job.status = isErr ? 'failed' : 'completed'
  job.completedAt = Date.now()
  job.output = safeOutput
  job.isError = isErr
  if (isErr) {
    job.errorMessage = safeOutput
  }
  return true
}

export function markPromotedJobStopped(job: PromotedBackgroundJob, message: string): void {
  job.status = 'failed'
  job.completedAt = Date.now()
  job.isError = true
  job.errorMessage = message
  if (!job.output) {
    job.output = message
  }
}
