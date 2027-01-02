// A command Pelago Direct put into the background is one of the chat's background commands from then on.
import { commandEnded, commandGone, commandRunsOn } from '../pelago-tools/background/background-commands'
import { signOfLife } from './pelago-direct-command-life'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import type { PromotedBackgroundJobSnapshot } from './pelago-direct-background-promotion-format'

/** `run_shell(python a.py)`: an employee reads the command, other tools keep their name. */
const labelOf = ({ label, toolName }: PromotedBackgroundJobSnapshot): string =>
  toolName === 'run_shell' ? label.replace(/^run_shell\((.*)\)$/s, '$1') : label

export function followDirectBackgroundJobs(jobs: PelagoDirectBackgroundJobRegistry): void {
  const { sessionId } = jobs
  jobs.onJobEvent(({ type, job }) => {
    if (type === 'promoted') {
      // A web page or the like ends with the chat, never by itself.
      if (!job.staysOn) {
        commandRunsOn({
          sessionId,
          id: job.jobId,
          label: `${labelOf(job)} (${job.jobId})`,
          startedAt: job.startedAt,
          stop: () => void jobs.cancelJob(job.jobId, 'stopped'),
          ...(job.life
            ? { signOfLife: () => signOfLife(job.life!), end: () => jobs.endJob(job.jobId, 'no-sign-of-life') }
            : {}),
          told: (isTold) => jobs.markTold(job.jobId, isTold)
        })
      }
    } else if (type === 'completed' || type === 'failed') {
      commandEnded(sessionId, job.jobId, {
        text: job.output,
        isError: type === 'failed',
        ...(job.untrustedSourceLabel ? { isOutside: true } : {})
      })
    } else {
      commandGone(sessionId, job.jobId)
    }
  })
}
