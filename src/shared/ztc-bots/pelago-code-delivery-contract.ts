// Bounded structured code delivery summary attached by Pelago server to code-producing delegations & workers.

export type PelagoCodeDeliveryFileStatus =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'untracked'

export type PelagoCodeDeliveryFileStat = {
  path: string
  status: PelagoCodeDeliveryFileStatus
  addedLines?: number
  removedLines?: number
}

export type PelagoCodeDeliveryCheck = {
  command: string
  exitCode: number | null
  timedOut?: boolean
}

export type PelagoCodeDeliveryPrLifecycleState =
  | 'draft'
  | 'open'
  | 'review'
  | 'checks_pending'
  | 'merging'
  | 'settled'
  | 'ci_failed'
  | 'escalated'

export type PelagoCodeDeliveryPullRequest = {
  url: string
  number?: number
  state: PelagoCodeDeliveryPrLifecycleState
  fixAttempts?: number
  escalationReason?: string
}

export type PelagoCodeDeliverySummary = {
  worktreeId: string
  repoId?: string
  repoName?: string
  worktreePath?: string
  branch: string
  baseRef?: string
  baseCommit?: string
  headCommit?: string
  changedFileCount: number
  addedLines: number
  removedLines: number
  files: PelagoCodeDeliveryFileStat[]
  checks: PelagoCodeDeliveryCheck[]
  dispatchId?: string
  pullRequest?: PelagoCodeDeliveryPullRequest
  mergedIntoBranch?: string
  mergedAt?: string
  mergedCommitSha?: string
  worktreeRemoved?: boolean
  collectedAt: string
}

export const MAX_CODE_DELIVERY_FILES = 25
export const MAX_CODE_DELIVERY_CHECKS = 6

const VALID_FILE_STATUSES = new Set<PelagoCodeDeliveryFileStatus>([
  'added',
  'modified',
  'deleted',
  'renamed',
  'untracked'
])

const VALID_PR_STATES = new Set<PelagoCodeDeliveryPrLifecycleState>([
  'draft',
  'open',
  'review',
  'checks_pending',
  'merging',
  'settled',
  'ci_failed',
  'escalated'
])

function parsePullRequestSummary(raw: unknown): PelagoCodeDeliveryPullRequest | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const row = raw as Record<string, unknown>
  const url = boundedStr(row.url, 512)
  const state =
    typeof row.state === 'string' &&
    VALID_PR_STATES.has(row.state as PelagoCodeDeliveryPrLifecycleState)
      ? (row.state as PelagoCodeDeliveryPrLifecycleState)
      : null
  if (!url || !state) {
    return undefined
  }
  const number = nonNegInt(row.number)
  const fixAttempts = nonNegInt(row.fixAttempts)
  const escalationReason = boundedStr(row.escalationReason, 256)
  return {
    url,
    ...(number !== undefined && number > 0 ? { number } : {}),
    state,
    ...(fixAttempts !== undefined ? { fixAttempts } : {}),
    ...(escalationReason ? { escalationReason } : {})
  }
}

const UNSAFE_DELIVERY_TEXT_RE =
  /[\p{Cc}\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/gu

function boundedStr(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const cleaned = value.replace(UNSAFE_DELIVERY_TEXT_RE, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned || cleaned.length > max) {
    return undefined
  }
  return cleaned
}

function nonNegInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

export function parsePelagoCodeDeliverySummary(raw: unknown): PelagoCodeDeliverySummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const obj = raw as Record<string, unknown>
  const worktreeId = boundedStr(obj.worktreeId, 256)
  const branch = boundedStr(obj.branch, 256)
  if (!worktreeId || !branch) {
    return null
  }
  const changedFileCount = nonNegInt(obj.changedFileCount) ?? 0
  const addedLines = nonNegInt(obj.addedLines) ?? 0
  const removedLines = nonNegInt(obj.removedLines) ?? 0
  const collectedAt = boundedStr(obj.collectedAt, 64) ?? new Date(0).toISOString()

  const files: PelagoCodeDeliveryFileStat[] = []
  if (Array.isArray(obj.files)) {
    for (const entry of obj.files.slice(0, MAX_CODE_DELIVERY_FILES)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const row = entry as Record<string, unknown>
      const path = boundedStr(row.path, 512)
      const status =
        typeof row.status === 'string' &&
        VALID_FILE_STATUSES.has(row.status as PelagoCodeDeliveryFileStatus)
          ? (row.status as PelagoCodeDeliveryFileStatus)
          : null
      if (!path || !status) {
        continue
      }
      const fileAdded = nonNegInt(row.addedLines)
      const fileRemoved = nonNegInt(row.removedLines)
      files.push({
        path,
        status,
        ...(fileAdded !== undefined ? { addedLines: fileAdded } : {}),
        ...(fileRemoved !== undefined ? { removedLines: fileRemoved } : {})
      })
    }
  }

  const checks: PelagoCodeDeliveryCheck[] = []
  if (Array.isArray(obj.checks)) {
    for (const entry of obj.checks.slice(0, MAX_CODE_DELIVERY_CHECKS)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const row = entry as Record<string, unknown>
      const command = boundedStr(row.command, 256)
      const exitCode =
        row.exitCode === null
          ? null
          : typeof row.exitCode === 'number' && Number.isInteger(row.exitCode)
            ? row.exitCode
            : undefined
      if (!command || exitCode === undefined) {
        continue
      }
      checks.push({
        command,
        exitCode,
        ...(row.timedOut === true ? { timedOut: true } : {})
      })
    }
  }

  const repoId = boundedStr(obj.repoId, 256)
  const repoName = boundedStr(obj.repoName, 256)
  const worktreePath = boundedStr(obj.worktreePath, 1024)
  const baseRef = boundedStr(obj.baseRef, 256)
  const baseCommit = boundedStr(obj.baseCommit, 128)
  const headCommit = boundedStr(obj.headCommit, 128)
  const dispatchId = boundedStr(obj.dispatchId, 128)
  const pullRequest = parsePullRequestSummary(obj.pullRequest)
  const mergedIntoBranch = boundedStr(obj.mergedIntoBranch, 256)
  const mergedAt = boundedStr(obj.mergedAt, 64)
  const mergedCommitSha = boundedStr(obj.mergedCommitSha, 128)
  const worktreeRemoved = obj.worktreeRemoved === true

  return {
    worktreeId,
    ...(repoId ? { repoId } : {}),
    ...(repoName ? { repoName } : {}),
    ...(worktreePath ? { worktreePath } : {}),
    branch,
    ...(baseRef ? { baseRef } : {}),
    ...(baseCommit ? { baseCommit } : {}),
    ...(headCommit ? { headCommit } : {}),
    changedFileCount,
    addedLines,
    removedLines,
    files,
    checks,
    ...(dispatchId ? { dispatchId } : {}),
    ...(pullRequest ? { pullRequest } : {}),
    ...(mergedIntoBranch ? { mergedIntoBranch } : {}),
    ...(mergedAt ? { mergedAt } : {}),
    ...(mergedCommitSha ? { mergedCommitSha } : {}),
    ...(worktreeRemoved ? { worktreeRemoved: true } : {}),
    collectedAt
  }
}
