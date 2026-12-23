// Host-side implementation for native `code_branch_inspect` (strict authorization + NUL-safe scrubbed diff preview).
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { isOrgAncestor } from '../../shared/ztc-bots/pelago-org-tree'
import {
  collectCodeDeliveryForSession,
  collectWorktreeCodeDeliverySummary
} from '../bots/pelago-org/pelago-code-delivery-summary'
import { parseDelegationDeliverables } from '../bots/pelago-org/pelago-delegation-deliverables'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { canonicalOrcaSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { buildSafeUnifiedDiffPreview } from './pelago-direct-collab-diff-preview'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'

const DEFAULT_DIFF_PREVIEW_CHARS = 6_000
const MAX_DIFF_PREVIEW_CHARS = 16_000

function sessionIdCandidates(sessionId: string): string[] {
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  return canonical && canonical !== sessionId ? [sessionId, canonical] : [sessionId]
}

async function resolveAuthorizedWorktreeForInspect(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { worktreeId?: string; dispatchId?: string }
): Promise<{
  worktreeId: string
  worktreePath: string
  repoId?: string
  repoName?: string
  baseRef?: string | null
  dispatchId?: string
  workerSessionId?: string | null
  workerState?: string
} | null> {
  const db = runtime.getOrchestrationDb?.()
  const callerSessions = new Set(sessionIdCandidates(sessionId))

  if (input.dispatchId) {
    if (!db) {
      throw new Error('Orchestration store is unavailable; cannot inspect worker dispatch.')
    }
    const dispatch = db.getDispatchContextById(input.dispatchId)
    if (!dispatch) {
      throw new Error(`Worker dispatch not found: ${input.dispatchId}`)
    }
    const creatorSession = dispatch.creator_orca_session_id
    const creatorOwns =
      Boolean(creatorSession) &&
      (callerSessions.has(creatorSession!) ||
        (isOrcaSessionId(creatorSession!) &&
          callerSessions.has(canonicalOrcaSessionId(creatorSession!))))
    if (!creatorOwns) {
      const delegations = await runtime.pelagoOrg.listDelegations({ limit: 500 }).catch(() => [])
      const bots = runtime.bots.list()
      const botById = new Map(bots.map((b) => [b.id, b]))
      const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
      const allowedByOrg = delegations.some((d) => {
        const assignee = botById.get(d.assigneeBotId)
        if (assignee?.chatSessionId && d.assigneeSessionId === assignee.chatSessionId) {
          return false
        }
        return (
          Boolean(creatorSession) &&
          d.assigneeSessionId === creatorSession &&
          (d.issuerBotId === callerBot.id ||
            isOrgAncestor(bots, callerBot.id, d.assigneeBotId, departments))
        )
      })
      if (!allowedByOrg) {
        throw new Error(`Not authorized to inspect worker dispatch ${input.dispatchId}.`)
      }
    }
    const workerRow = db.getWorkerDispatch(input.dispatchId)
    const dispatchWorktreeId = workerRow?.worktree_id ?? null
    const wt = dispatchWorktreeId
      ? await runtime
          .showManagedWorktree?.(`id:${dispatchWorktreeId}`, LOCAL_EXECUTION_HOST_ID)
          .catch(() => null)
      : null
    if (!wt || wt.isMainWorktree) {
      throw new Error(`Isolated worktree for dispatch ${input.dispatchId} is no longer available.`)
    }
    const repoName =
      runtime.listRepos?.().find((r) => r.id === wt.repoId)?.displayName ?? wt.displayName
    return {
      worktreeId: wt.id,
      worktreePath: wt.path,
      repoId: wt.repoId,
      repoName,
      baseRef: wt.baseRef,
      dispatchId: dispatch.id,
      workerSessionId: dispatch.assignee_orca_session_id,
      workerState: workerRow?.state
    }
  }

  if (input.worktreeId) {
    const rawId = input.worktreeId.replace(/^id:/i, '').trim()
    const wt = await runtime
      .showManagedWorktree?.(`id:${rawId}`, LOCAL_EXECUTION_HOST_ID)
      .catch(() => null)
    if (!wt || wt.isMainWorktree) {
      throw new Error(`Isolated worktree not found: ${input.worktreeId}`)
    }
    const delegations = await runtime.pelagoOrg.listDelegations({ limit: 500 }).catch(() => [])
    const bots = runtime.bots.list()
    const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
    const inAuthorizedDelegation = delegations.some((d) => {
      const parsed = parseDelegationDeliverables(d.resultJson)
      const matchesWt =
        parsed.codeDelivery?.worktreeId === wt.id ||
        parsed.codeDeliveries.some((cd) => cd.worktreeId === wt.id)
      if (!matchesWt) {
        return false
      }
      return (
        d.assigneeBotId === callerBot.id ||
        d.issuerBotId === callerBot.id ||
        isOrgAncestor(bots, callerBot.id, d.assigneeBotId, departments)
      )
    })
    const linked = db
      ?.listDispatchLinksCreatedByAny({ orcaSessionIds: [...callerSessions], paneKeys: [] })
      .find((link) => link.worktreeId === wt.id)
    if (!inAuthorizedDelegation && !linked) {
      throw new Error(`Not authorized to inspect worktree ${input.worktreeId}.`)
    }
    const workerRow = linked ? db?.getWorkerDispatch(linked.id) : null
    const repoName =
      runtime.listRepos?.().find((r) => r.id === wt.repoId)?.displayName ?? wt.displayName
    return {
      worktreeId: wt.id,
      worktreePath: wt.path,
      repoId: wt.repoId,
      repoName,
      baseRef: wt.baseRef,
      dispatchId: linked?.id,
      workerSessionId: linked?.assigneeOrcaSessionId,
      workerState: workerRow?.state
    }
  }

  return null
}

export async function inspectCollabCodeBranch(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    worktreeId?: string
    dispatchId?: string
    includeDiffPreview?: boolean
    maxDiffChars?: number
  }
): Promise<Record<string, unknown>> {
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const maxDiffChars = Math.max(
    500,
    Math.min(MAX_DIFF_PREVIEW_CHARS, input.maxDiffChars ?? DEFAULT_DIFF_PREVIEW_CHARS)
  )
  const target = await resolveAuthorizedWorktreeForInspect(runtime, callerBot, sessionId, input)
  let resolvedWorktreePath: string | null = target?.worktreePath ?? null
  let workerState = target?.workerState
  let summary = target
    ? await collectWorktreeCodeDeliverySummary({
        worktreeId: target.worktreeId,
        worktreePath: target.worktreePath,
        repoId: target.repoId,
        repoName: target.repoName,
        baseRef: target.baseRef,
        dispatchId: target.dispatchId,
        workerSessionId: target.workerSessionId,
        vaultSecrets
      })
    : await collectCodeDeliveryForSession(runtime, sessionId, vaultSecrets)

  if (!summary && !target) {
    const db = runtime.getOrchestrationDb?.()
    const links =
      db?.listDispatchLinksCreatedByAny({
        orcaSessionIds: sessionIdCandidates(sessionId),
        paneKeys: []
      }) ?? []
    const newest = links.toSorted((a, b) => b.at - a.at)[0]
    if (newest?.worktreeId) {
      const wt = await runtime
        .showManagedWorktree?.(`id:${newest.worktreeId}`, LOCAL_EXECUTION_HOST_ID)
        .catch(() => null)
      const workerRow = db?.getWorkerDispatch(newest.id)
      if (wt && !wt.isMainWorktree) {
        resolvedWorktreePath = wt.path
        workerState = workerRow?.state ?? 'unknown'
        const repoName =
          runtime.listRepos?.().find((r) => r.id === wt.repoId)?.displayName ?? wt.displayName
        summary = await collectWorktreeCodeDeliverySummary({
          worktreeId: wt.id,
          worktreePath: wt.path,
          repoId: wt.repoId,
          repoName,
          baseRef: wt.baseRef,
          dispatchId: newest.id,
          workerSessionId: newest.assigneeOrcaSessionId,
          vaultSecrets
        })
      }
    }
  }

  if (!summary) {
    return {
      found: false,
      ...(workerState ? { workerState } : {}),
      message: 'No isolated code branch or worker dispatch found for this session.'
    }
  }

  if (!resolvedWorktreePath && summary.worktreeId) {
    const wt = await runtime
      .showManagedWorktree?.(`id:${summary.worktreeId}`, LOCAL_EXECUTION_HOST_ID)
      .catch(() => null)
    if (wt && !wt.isMainWorktree) {
      resolvedWorktreePath = wt.path
    }
  }

  let diffPreview: string | undefined
  let diffTruncated = false
  if (input.includeDiffPreview && resolvedWorktreePath) {
    const preview = await buildSafeUnifiedDiffPreview(
      resolvedWorktreePath,
      summary.baseCommit ?? summary.baseRef,
      maxDiffChars,
      vaultSecrets
    )
    diffPreview = preview.diffPreview
    diffTruncated = preview.truncated
  }

  return {
    found: true,
    ...(workerState ? { workerState } : {}),
    codeDelivery: summary,
    ...(diffPreview !== undefined ? { diffPreview, diffTruncated } : {})
  }
}
