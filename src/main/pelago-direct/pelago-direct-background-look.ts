// `background look <job>` and `background end <job>`: how an employee of Pelago Direct looks after a command it left
// running. They reach only its own commands in this chat, so nobody is asked. Codex and Antigravity have tools for it.
import { untrustedContent } from '../../shared/quoted-text-fence'
import { commandGone } from '../pelago-tools/background/background-commands'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import { formatDurationSeconds, type PromotedBackgroundJobSnapshot } from './pelago-direct-background-promotion-format'
import { lastOutput } from './pelago-direct-command-life'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const LOOK_RE = /^\s*background\s+(look|end)(?:\s+(\S+))?\s*$/
/** How long a program may take to end. */
const ENDS_WITHIN_MS = 10_000

const shown = (job: PromotedBackgroundJobSnapshot, output: string): string => {
  const text = output.trim() || '(nothing yet)'
  return job.untrustedSourceLabel ? untrustedContent(job.untrustedSourceLabel, text) : text
}

/** Null for every other command. */
export async function lookAtBackgroundCommand(
  { backgroundJobs: jobs, secrets }: { backgroundJobs?: PelagoDirectBackgroundJobRegistry; secrets: readonly string[] },
  toolName: string,
  command: unknown
): Promise<{ text: string; isError: boolean } | null> {
  const [, action, id] = (toolName === 'run_shell' && typeof command === 'string' && LOOK_RE.exec(command)) || []
  if (!action || !jobs) {
    return null
  }
  const job = id ? jobs.getJob(id) : null
  if (!job) {
    const known = jobs.listJobs().filter(({ status }) => status === 'running').map(({ jobId, label }) => `${jobId} (${label})`)
    return { text: known.length > 0 ? `Running in the background: ${known.join('; ')}.` : 'Nothing of yours runs in the background.', isError: Boolean(id) }
  }
  if (action === 'end' && job.status === 'running') {
    jobs.endJob(job.jobId, 'ended-by-employee')
    await jobs.waitForJob(job.jobId, ENDS_WITHIN_MS)
  }
  const now = jobs.getJob(job.jobId) ?? job
  const ran = formatDurationSeconds(now.startedAt, now.completedAt ?? Date.now())
  if (now.status === 'running') {
    const last = now.life ? scrubDirectToolText(lastOutput(now.life), secrets) : ''
    return {
      text: `${action === 'end' ? 'It has not ended yet; it' : 'It'} runs since ${ran}.${now.life ? ` The last it wrote:\n${shown(now, last)}` : ''}`,
      isError: false
    }
  }
  // Read here, so no message brings it once more.
  jobs.markTold(job.jobId, true)
  commandGone(jobs.sessionId, job.jobId)
  return { text: `It has ended after ${ran}. What it wrote:\n${shown(now, now.output)}`, isError: false }
}
