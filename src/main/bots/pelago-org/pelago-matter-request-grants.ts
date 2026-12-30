// In-memory matter-scoped single-step / single-tool grants approved via `approval_request`.
// Grants expire automatically when the task/run ends, after chat TTL, on mode change, or on app restart.
import type {
  PelagoMatterRequestBoundary,
  PelagoMatterRequestTargetKind
} from '../../../shared/ztc-bots/pelago-matter-request-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { CHAT_GRANT_TTL_MS, TASK_GRANT_TTL_MS } from './pelago-matter-approval-grants'

export type MatterRequestGrant = {
  proposalId: string
  actorBotId: string
  sessionId: string
  matterKey: string
  taskKey?: string
  delegationId: string | null
  pipelineRunId: string | null
  boundary: PelagoMatterRequestBoundary
  targetKind: PelagoMatterRequestTargetKind
  canonicalTarget: string
  governancePolicy: PelagoGovernancePolicy
  approvedByBotId: string | null
  expiresAt: number
}

type SessionGateBlock = {
  targetKind: PelagoMatterRequestTargetKind
  canonicalTarget: string
  detail: string
  recordedAt: number
}

const SESSION_BLOCK_TTL_MS = 30 * 60 * 1_000
const MAX_ORIGIN_SESSIONS = 512
const grants = new Map<string, MatterRequestGrant>()
const sessionGateBlocks = new Map<string, SessionGateBlock[]>()
const pipelineOriginSessions = new Map<string, string>()

export function recordPipelineRunOriginSession(runId: string, sessionId: string | undefined): void {
  if (!runId || !sessionId) {
    return
  }
  const mainSid = mainSessionOf(sessionId)
  if (pipelineOriginSessions.size >= MAX_ORIGIN_SESSIONS) {
    const oldest = pipelineOriginSessions.keys().next().value
    if (oldest !== undefined) {
      pipelineOriginSessions.delete(oldest)
    }
  }
  pipelineOriginSessions.set(runId, mainSid)
}

export function listPipelineRunIdsForOriginSession(sessionId: string | undefined): string[] {
  if (!sessionId) {
    return []
  }
  const mainSid = mainSessionOf(sessionId)
  const out: string[] = []
  for (const [runId, originSid] of pipelineOriginSessions) {
    if (originSid === mainSid) {
      out.push(runId)
    }
  }
  return out
}

function grantKey(input: {
  actorBotId: string
  scopeKey: string
  boundary: PelagoMatterRequestBoundary
  targetKind: PelagoMatterRequestTargetKind
  canonicalTarget: string
}): string {
  return JSON.stringify([
    input.actorBotId,
    input.scopeKey,
    input.boundary,
    input.targetKind,
    input.canonicalTarget
  ])
}

function targetKindsMatch(
  grantKind: PelagoMatterRequestTargetKind,
  queryKind: PelagoMatterRequestTargetKind
): boolean {
  if (grantKind === queryKind) {
    return true
  }
  // One unified web-access grant covers search, webpage reading, built-in browser navigation, and `pelago tab`.
  return (
    (grantKind === 'tool_web' || grantKind === 'tool_browser') &&
    (queryKind === 'tool_web' || queryKind === 'tool_browser')
  )
}
function pruneExpired(now: number): void {
  for (const [k, grant] of grants) {
    if (grant.expiresAt <= now) {
      grants.delete(k)
    }
  }
}

export function recordMatterRequestGrant(
  input: Omit<MatterRequestGrant, 'expiresAt'>,
  now = Date.now()
): MatterRequestGrant {
  pruneExpired(now)
  const scopeKey =
    input.approvedByBotId && input.taskKey ? input.taskKey : input.matterKey
  const ttl = scopeKey.startsWith('chat:') ? CHAT_GRANT_TTL_MS : TASK_GRANT_TTL_MS
  const grant: MatterRequestGrant = {
    ...input,
    expiresAt: now + ttl
  }
  grants.set(
    grantKey({
      actorBotId: grant.actorBotId,
      scopeKey,
      boundary: grant.boundary,
      targetKind: grant.targetKind,
      canonicalTarget: grant.canonicalTarget
    }),
    grant
  )
  return grant
}

export function findMatterRequestGrant(
  query: {
    actorBotId?: string
    sessionId?: string
    matterKey?: string
    taskKey?: string
    delegationId?: string | null
    pipelineRunId?: string | null
    boundary: PelagoMatterRequestBoundary
    targetKind: PelagoMatterRequestTargetKind
    canonicalTarget?: string
    governancePolicy?: PelagoGovernancePolicy
  },
  now = Date.now()
): MatterRequestGrant | null {
  pruneExpired(now)
  const mainSid = query.sessionId ? mainSessionOf(query.sessionId) : undefined
  for (const grant of grants.values()) {
    if (grant.expiresAt <= now) {
      continue
    }
    if (grant.boundary !== query.boundary || !targetKindsMatch(grant.targetKind, query.targetKind)) {
      continue
    }
    if (query.actorBotId && grant.actorBotId !== query.actorBotId) {
      continue
    }
    if (query.canonicalTarget && grant.canonicalTarget !== query.canonicalTarget) {
      continue
    }
    if (query.governancePolicy && grant.governancePolicy !== query.governancePolicy) {
      // A grant approved in balanced/autonomous mode never survives switching to strict (approval) mode.
      if (query.governancePolicy === 'approval') {
        continue
      }
    }
    const matchesMatter =
      (query.matterKey && grant.matterKey === query.matterKey) ||
      (query.taskKey && grant.taskKey === query.taskKey) ||
      (query.delegationId && grant.delegationId === query.delegationId) ||
      (query.pipelineRunId && grant.pipelineRunId === query.pipelineRunId) ||
      (mainSid && (grant.sessionId === mainSid || grant.matterKey === `chat:${mainSid}`))
    if (matchesMatter) {
      return grant
    }
  }
  return null
}

export function hasMatterOutsideToolGrant(
  query: {
    actorBotId?: string
    sessionId?: string
    targetKind: Extract<
      PelagoMatterRequestTargetKind,
      'tool_web' | 'tool_browser' | 'tool_vault' | 'tool_server' | 'tool_mcp' | 'tool_a2a'
    >
    canonicalTarget?: string
    governancePolicy?: PelagoGovernancePolicy
  },
  now = Date.now()
): MatterRequestGrant | null {
  return findMatterRequestGrant(
    {
      ...query,
      boundary: 'outside_tool'
    },
    now
  )
}

export function revokeMatterRequestGrantsForDelegation(delegationId: string): number {
  let removed = 0
  for (const [k, grant] of grants) {
    if (
      grant.delegationId === delegationId ||
      grant.matterKey === `task:${delegationId}` ||
      grant.taskKey === `own:${delegationId}`
    ) {
      grants.delete(k)
      removed += 1
    }
  }
  return removed
}

export function revokeMatterRequestGrantsForPipelineRun(pipelineRunId: string): number {
  pipelineOriginSessions.delete(pipelineRunId)
  let removed = 0
  for (const [k, grant] of grants) {
    if (grant.pipelineRunId === pipelineRunId) {
      grants.delete(k)
      removed += 1
    }
  }
  return removed
}

export function recordSessionGateBlock(
  sessionId: string | undefined,
  targetKind: PelagoMatterRequestTargetKind,
  canonicalTarget: string,
  detail: string,
  now = Date.now()
): void {
  if (!sessionId) {
    return
  }
  const mainSid = mainSessionOf(sessionId)
  const existing = (sessionGateBlocks.get(mainSid) ?? []).filter(
    (entry) => now - entry.recordedAt < SESSION_BLOCK_TTL_MS && entry.canonicalTarget !== canonicalTarget
  )
  existing.push({ targetKind, canonicalTarget, detail: detail.slice(0, 240), recordedAt: now })
  sessionGateBlocks.set(mainSid, existing.slice(-10))
}

export function getSessionGateBlock(
  sessionId: string | undefined,
  targetKind: PelagoMatterRequestTargetKind,
  now = Date.now()
): SessionGateBlock | null {
  if (!sessionId) {
    return null
  }
  const mainSid = mainSessionOf(sessionId)
  const list = sessionGateBlocks.get(mainSid)
  if (!list) {
    return null
  }
  return (
    list
      .toReversed()
      .find((entry) => entry.targetKind === targetKind && now - entry.recordedAt < SESSION_BLOCK_TTL_MS) ??
    null
  )
}

export function listMatterOutsideToolGrants(
  query: {
    actorBotId?: string
    sessionId?: string
    targetKind: Extract<
      PelagoMatterRequestTargetKind,
      'tool_web' | 'tool_browser' | 'tool_vault' | 'tool_server' | 'tool_mcp' | 'tool_a2a'
    >
    governancePolicy?: PelagoGovernancePolicy
  },
  now = Date.now()
): MatterRequestGrant[] {
  pruneExpired(now)
  const mainSid = query.sessionId ? mainSessionOf(query.sessionId) : undefined
  const matched: MatterRequestGrant[] = []
  for (const grant of grants.values()) {
    if (grant.expiresAt <= now) {
      continue
    }
    if (grant.boundary !== 'outside_tool' || !targetKindsMatch(grant.targetKind, query.targetKind)) {
      continue
    }
    if (query.actorBotId && grant.actorBotId !== query.actorBotId) {
      continue
    }
    if (
      query.governancePolicy &&
      grant.governancePolicy !== query.governancePolicy &&
      query.governancePolicy === 'approval'
    ) {
      continue
    }
    if (mainSid && (grant.sessionId === mainSid || grant.matterKey === `chat:${mainSid}`)) {
      matched.push(grant)
    }
  }
  return matched
}

export function clearMatterRequestGrantsForTests(): void {
  grants.clear()
  sessionGateBlocks.clear()
  pipelineOriginSessions.clear()
}
