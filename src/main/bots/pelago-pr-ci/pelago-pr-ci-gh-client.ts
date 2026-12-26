// Zero-secret local `gh` CLI client over `@orca/process-host` (`runProcess`, zero sync spawn).
import { runProcess } from '@orca/process-host'
import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { validateGhPrRef, validateGhRunId } from './pelago-pr-ci-ref-validation'
import type { PelagoPrFailedCheck, PelagoPrSnapshot } from './pelago-pr-ci-types'

export type GhProcessRunner = (
  spec: ProcessSpec,
  outputCapture?: 'head' | 'tail'
) => Promise<ProcessResult>

export type PelagoPrGhClient = {
  viewPullRequest: (
    repoPath: string,
    prRef: string,
    signal?: AbortSignal
  ) => Promise<PelagoPrSnapshot | null>
  fetchFailedCheckLogs: (
    repoPath: string,
    checks: readonly PelagoPrFailedCheck[],
    signal?: AbortSignal
  ) => Promise<PelagoPrFailedCheck[]>
}

const GH_VIEW_FIELDS = [
  'number',
  'url',
  'title',
  'state',
  'isDraft',
  'autoMergeRequest',
  'mergeable',
  'reviewDecision',
  'reviewRequests',
  'headRefOid',
  'headRefName',
  'baseRefName',
  'statusCheckRollup',
  'updatedAt'
].join(',')

const GH_VIEW_TIMEOUT_MS = 20_000
const GH_LOG_TIMEOUT_MS = 25_000
const MAX_CHECK_LOG_CHARS = 4_000
const MAX_FAILED_LOG_RUNS = 3
const ACTIONS_RUN_ID_RE = /\/actions\/runs\/(\d+)/

const FAILING_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'STARTUP_FAILURE',
  'ACTION_REQUIRED',
  'ERROR',
  'CANCELLED'
])
const PENDING_STATUSES = new Set(['QUEUED', 'IN_PROGRESS', 'PENDING', 'EXPECTED', 'WAITING'])

function buildSanitizedGhEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GH_PROMPT_DISABLED: '1',
    GIT_TERMINAL_PROMPT: '0',
    NO_COLOR: '1'
  }
  const allowKeys = [
    'PATH',
    'Path',
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'APPDATA',
    'LOCALAPPDATA',
    'XDG_CONFIG_HOME',
    'GH_CONFIG_DIR',
    'GH_HOST',
    'SYSTEMROOT',
    'SystemRoot',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY'
  ]
  for (const key of allowKeys) {
    const val = process.env[key]
    if (val !== undefined) {
      env[key] = val
    }
  }
  return env
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) {
    return undefined
  }
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

function extractActionsRunId(url: string | undefined): string | undefined {
  if (!url) {
    return undefined
  }
  return validateGhRunId(ACTIONS_RUN_ID_RE.exec(url)?.[1]) ?? undefined
}

function parseChecksRollup(rawRollup: unknown): {
  checksState: PelagoPrSnapshot['checksState']
  checksOver: boolean
  failedChecks: PelagoPrFailedCheck[]
  failedAtMs?: number
} {
  if (!Array.isArray(rawRollup) || rawRollup.length === 0) {
    return { checksState: 'none', checksOver: true, failedChecks: [] }
  }
  const failedChecks: PelagoPrFailedCheck[] = []
  let hasPending = false
  let hasSuccess = false
  let latestFailedAtMs: number | undefined

  for (const entry of rawRollup) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const row = entry as Record<string, unknown>
    const name =
      (typeof row.name === 'string' && row.name.trim()) ||
      (typeof row.context === 'string' && row.context.trim()) ||
      'check'
    const status = typeof row.status === 'string' ? row.status.toUpperCase() : ''
    const state = typeof row.state === 'string' ? row.state.toUpperCase() : ''
    const conclusion = typeof row.conclusion === 'string' ? row.conclusion.toUpperCase() : ''
    const detailsUrl =
      (typeof row.detailsUrl === 'string' && row.detailsUrl.trim()) ||
      (typeof row.targetUrl === 'string' && row.targetUrl.trim()) ||
      undefined
    const completedAtMs = parseTimestampMs(row.completedAt) ?? parseTimestampMs(row.startedAt)

    if (PENDING_STATUSES.has(status) || PENDING_STATUSES.has(state)) {
      hasPending = true
      continue
    }
    if (FAILING_CONCLUSIONS.has(conclusion) || FAILING_CONCLUSIONS.has(state)) {
      failedChecks.push({
        name,
        runId: extractActionsRunId(detailsUrl),
        conclusion: conclusion || state,
        detailsUrl
      })
      if (completedAtMs !== undefined) {
        latestFailedAtMs =
          latestFailedAtMs === undefined ? completedAtMs : Math.max(latestFailedAtMs, completedAtMs)
      }
      continue
    }
    hasSuccess = true
  }

  const checksState: PelagoPrSnapshot['checksState'] =
    failedChecks.length > 0
      ? 'failure'
      : hasPending
        ? 'pending'
        : hasSuccess
          ? 'success'
          : 'none'
  return {
    checksState,
    checksOver: !hasPending,
    failedChecks,
    ...(latestFailedAtMs !== undefined ? { failedAtMs: latestFailedAtMs } : {})
  }
}

/** Parses `gh pr view --json ...` JSON stdout into a normalized `PelagoPrSnapshot`. */
export function parseGhPrViewJson(stdout: string): PelagoPrSnapshot | null {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const obj = raw as Record<string, unknown>
  const number = typeof obj.number === 'number' && Number.isInteger(obj.number) ? obj.number : 0
  const url = typeof obj.url === 'string' ? obj.url.trim() : ''
  const stateRaw = typeof obj.state === 'string' ? obj.state.toUpperCase() : ''
  const state =
    stateRaw === 'MERGED' || stateRaw === 'CLOSED' || stateRaw === 'OPEN' ? stateRaw : null
  if (!number || !url || !state) {
    return null
  }
  const mergeableRaw = typeof obj.mergeable === 'string' ? obj.mergeable.toUpperCase() : ''
  const mergeable: PelagoPrSnapshot['mergeable'] =
    mergeableRaw === 'MERGEABLE' || mergeableRaw === 'CONFLICTING' ? mergeableRaw : 'UNKNOWN'
  const reviewRequests = Array.isArray(obj.reviewRequests) ? obj.reviewRequests : []
  const reviewDecision = typeof obj.reviewDecision === 'string' ? obj.reviewDecision.trim() : ''
  const rollup = parseChecksRollup(obj.statusCheckRollup)
  return {
    number,
    url,
    title: typeof obj.title === 'string' ? obj.title.trim() : `PR #${number}`,
    state,
    isDraft: obj.isDraft === true,
    autoMergeEnabled: Boolean(obj.autoMergeRequest),
    mergeable,
    hasReviewActivity: reviewRequests.length > 0 || reviewDecision.length > 0,
    headRefOid: typeof obj.headRefOid === 'string' ? obj.headRefOid.trim() : '',
    headRefName: typeof obj.headRefName === 'string' ? obj.headRefName.trim() : undefined,
    baseRefName: typeof obj.baseRefName === 'string' ? obj.baseRefName.trim() : undefined,
    checksState: rollup.checksState,
    checksOver: rollup.checksOver,
    failedChecks: rollup.failedChecks,
    failedAtMs: rollup.failedAtMs,
    updatedAtMs: parseTimestampMs(obj.updatedAt)
  }
}

/** Creates a zero-secret local `gh` client backed exclusively by `@orca/process-host`. */
export function createPelagoPrGhClient(options?: {
  ghProgram?: string
  runner?: GhProcessRunner
  vaultSecrets?: readonly string[]
}): PelagoPrGhClient {
  const ghProgram = options?.ghProgram ?? 'gh'
  const runner = options?.runner ?? runProcess
  const vaultSecrets = options?.vaultSecrets ?? []

  return {
    async viewPullRequest(repoPath, prRef, signal) {
      const safePrRef = validateGhPrRef(prRef)
      if (!safePrRef) {
        return null
      }
      const result = await runner(
        {
          program: ghProgram,
          args: ['pr', 'view', '--json', GH_VIEW_FIELDS, '--', safePrRef],
          cwd: repoPath,
          env: buildSanitizedGhEnv(),
          timeoutMs: GH_VIEW_TIMEOUT_MS,
          maxOutputBytes: 1024 * 1024,
          signal
        },
        'head'
      ).catch(() => null)
      if (!result || result.timedOut || result.code !== 0 || !result.stdout.trim()) {
        return null
      }
      return parseGhPrViewJson(result.stdout)
    },

    async fetchFailedCheckLogs(repoPath, checks, signal) {
      const seenRunIds = new Set<string>()
      const logsByRunId = new Map<string, string>()

      for (const check of checks) {
        const safeRunId = validateGhRunId(check.runId)
        if (!safeRunId || seenRunIds.has(safeRunId) || seenRunIds.size >= MAX_FAILED_LOG_RUNS) {
          continue
        }
        seenRunIds.add(safeRunId)
        const result = await runner(
          {
            program: ghProgram,
            args: ['run', 'view', '--log-failed', '--', safeRunId],
            cwd: repoPath,
            env: buildSanitizedGhEnv(),
            timeoutMs: GH_LOG_TIMEOUT_MS,
            maxOutputBytes: 256 * 1024,
            signal
          },
          'tail'
        ).catch(() => null)
        if (result && !result.timedOut && result.code === 0 && result.stdout.trim()) {
          const scrubbed = scrubDirectToolText(result.stdout.trim(), vaultSecrets)
          const tail =
            scrubbed.length > MAX_CHECK_LOG_CHARS
              ? scrubbed.slice(-MAX_CHECK_LOG_CHARS)
              : scrubbed
          logsByRunId.set(safeRunId, tail)
        }
      }

      return checks.map((check) => {
        const safeRunId = validateGhRunId(check.runId)
        const excerpt = safeRunId ? logsByRunId.get(safeRunId) : check.logExcerpt
        return excerpt ? { ...check, logExcerpt: excerpt } : check
      })
    }
  }
}
