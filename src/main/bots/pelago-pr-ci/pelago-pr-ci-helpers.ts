// Pure PR URL extraction, tiered backoff polling schedule, and prompt-injection-safe Auto-CI-Fix prompt builder.
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type {
  PelagoPrFailedCheck,
  PelagoPrLifecycleState,
  PelagoPrSnapshot,
  PelagoPrTrackRecord
} from './pelago-pr-ci-types'

export const MAX_CI_FIX_ATTEMPTS = 3
export const PR_POLL_CHECKS_FAST_MS = 20_000
export const PR_POLL_CI_FAILED_MS = 30_000
export const PR_POLL_IDLE_BASE_MS = 60_000
export const PR_POLL_IDLE_MAX_MS = 300_000
export const PR_FIX_QUIET_WINDOW_MS = 180_000
export const PR_FIX_IN_FLIGHT_MAX_MS = 15 * 60 * 1000
export const PR_FIX_RECENT_FAILURE_MS = 24 * 60 * 60 * 1000
export const PR_FIX_PENDING_HANG_MS = 30 * 60 * 1000

const PR_URL_RE = /https?:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/g

/** Extracts deduplicated canonical PR URLs from agent output text. */
export function extractPullRequestUrls(text: string, maxUrls = 5): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const re = new RegExp(PR_URL_RE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const rawHost = match[1]?.toLowerCase() ?? ''
    const host = rawHost.startsWith('www.') ? rawHost.slice(4) : rawHost
    const owner = match[2] ?? ''
    const repo = match[3] ?? ''
    const num = match[4] ?? ''
    if (!host || !owner || !repo || !num) {
      continue
    }
    const url = `https://${host}/${owner}/${repo}/pull/${num}`
    if (!seen.has(url)) {
      seen.add(url)
      out.push(url)
      if (out.length >= maxUrls) {
        break
      }
    }
  }
  return out
}

/** Computes next poll delay in ms (null when terminal), backing off exponentially when idle/reviewing. */
export function computePrPollDelayMs(
  state: PelagoPrLifecycleState,
  idlePollCount: number,
  options?: {
    checksFastMs?: number
    ciFailedMs?: number
    idleBaseMs?: number
    idleMaxMs?: number
  }
): number | null {
  if (state === 'settled' || state === 'escalated') {
    return null
  }
  if (state === 'checks_pending' || state === 'merging') {
    return options?.checksFastMs ?? PR_POLL_CHECKS_FAST_MS
  }
  if (state === 'ci_failed') {
    return options?.ciFailedMs ?? PR_POLL_CI_FAILED_MS
  }
  const idleBase = options?.idleBaseMs ?? PR_POLL_IDLE_BASE_MS
  const idleMax = options?.idleMaxMs ?? PR_POLL_IDLE_MAX_MS
  const exponent = Math.max(0, Math.min(4, Math.floor(idlePollCount)))
  return Math.min(idleMax, idleBase * 2 ** exponent)
}

/** Formats a prompt-injection-safe Auto-CI-Fix instruction with fenced failing check logs. */
export function buildAutoCiFixPrompt(
  record: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot,
  failedChecks: readonly PelagoPrFailedCheck[]
): string {
  const header = [
    `CI checks failed on PR #${snapshot.number} (${snapshot.url}) at commit ${snapshot.headRefOid.slice(0, 12)}.`,
    `Bounded Auto-CI-Fix attempt ${record.fixAttempts}/${MAX_CI_FIX_ATTEMPTS}.`,
    'Diagnose the failure from the fenced logs below, fix the root cause, verify locally, then commit and push to the PR branch.',
    'If the failure is unrelated to your changes (external outage, billing, or non-fixable conflict), explain why and stop without pushing.'
  ]
  const details = failedChecks.map((check) => {
    const runPart = check.runId ? ` (run ${check.runId})` : ''
    const conclusionPart = check.conclusion ? ` [${check.conclusion}]` : ''
    const excerpt = check.logExcerpt?.trim()
    return excerpt
      ? `Check: ${check.name}${runPart}${conclusionPart}\n${excerpt}`
      : `Check: ${check.name}${runPart}${conclusionPart}`
  })
  return details.length === 0
    ? header.join('\n')
    : `${header.join('\n')}\n\n${fenceQuotedText(details.join('\n\n---\n\n'))}`
}
