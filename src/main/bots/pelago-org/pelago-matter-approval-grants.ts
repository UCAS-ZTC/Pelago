// Approvals that cover a whole matter. The owner's cover one delegation with everything handed on from it, or
// one chat; a manager's cover only the task of the employee who asked.
// Kept in memory on purpose, so an app restart always goes back to asking.
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { PELAGO_TERMINAL_DELEGATION_STATUSES } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

const HOUR_MS = 60 * 60 * 1000
export const TASK_GRANT_TTL_MS = 24 * HOUR_MS
export const CHAT_GRANT_TTL_MS = 4 * HOUR_MS
const MAX_DELEGATION_DEPTH = 16

export type ApprovalMatter = {
  /** `task:<topmost open delegation>` or `chat:<session>`. */
  matterKey: string
  /** `own:<own delegation>`: this employee's part only, never what they hand on. Absent in a chat. */
  taskKey?: string
  scopeKey: string
  governancePolicy: PelagoGovernancePolicy
}

type MatterGrant = ApprovalMatter & { proposalId: string; expiresAt: number }

const grants = new Map<string, MatterGrant>()

function grantId(matter: ApprovalMatter): string {
  return JSON.stringify([matter.matterKey, matter.scopeKey])
}

/** The matter a session is working on now. Null when it cannot be told, so the request stands alone. */
export async function resolveApprovalMatter(
  runtime: OrcaRuntimeService,
  askingSessionId: string
): Promise<{
  matterKey: string
  taskKey?: string
  /** Title of the employee's own active delegation, when in a delegated task. */
  ownTaskTitle?: string
  /** Set when the matter is a larger task than the one this session was given. */
  largerTaskTitle?: string
} | null> {
  // A sub-agent works on the matter of the main agent that started it.
  const sessionId = mainSessionOf(askingSessionId)
  try {
    const own = await runtime.pelagoOrg.findActiveDelegationForSession(sessionId)
    if (!own) {
      return { matterKey: `chat:${sessionId}` }
    }
    let current = own
    for (let depth = 0; depth < MAX_DELEGATION_DEPTH && current.parentDelegationId; depth += 1) {
      const parent = await runtime.pelagoOrg.store().getDelegation(current.parentDelegationId)
      if (!parent || PELAGO_TERMINAL_DELEGATION_STATUSES.includes(parent.status)) {
        break
      }
      current = parent
    }
    return {
      matterKey: `task:${current.delegationId}`,
      taskKey: `own:${own.delegationId}`,
      ...(own.title?.trim() ? { ownTaskTitle: own.title.trim() } : {}),
      ...(current === own ? {} : { largerTaskTitle: current.title })
    }
  } catch {
    return null
  }
}

export function recordMatterGrant(
  matter: ApprovalMatter,
  proposalId: string,
  now = Date.now()
): void {
  for (const [id, grant] of grants) {
    if (grant.expiresAt <= now) {
      grants.delete(id)
    }
  }
  const ttl = matter.matterKey.startsWith('chat:') ? CHAT_GRANT_TTL_MS : TASK_GRANT_TTL_MS
  grants.set(grantId(matter), { ...matter, proposalId, expiresAt: now + ttl })
}

/** The part of a matter a manager can approve: the employee's own task. Null in a chat. */
export function ownTaskOf(matter: ApprovalMatter): ApprovalMatter | null {
  return matter.taskKey ? { ...matter, matterKey: matter.taskKey } : null
}

/** The approval that covers this request, if any. A change of governance mode ends earlier approvals. */
export function findMatterGrant(matter: ApprovalMatter, now = Date.now()): string | null {
  const ownTask = ownTaskOf(matter)
  return findGrant(matter, now) ?? (ownTask && findGrant(ownTask, now))
}

function findGrant(matter: ApprovalMatter, now: number): string | null {
  const id = grantId(matter)
  const grant = grants.get(id)
  if (!grant) {
    return null
  }
  if (grant.expiresAt <= now || grant.governancePolicy !== matter.governancePolicy) {
    grants.delete(id)
    return null
  }
  return grant.proposalId
}

export function isSameApprovalMatter(a: ApprovalMatter, b: ApprovalMatter): boolean {
  return grantId(a) === grantId(b) && a.governancePolicy === b.governancePolicy
}

/** Test-only cleanup helper. */
export function clearMatterGrantsForTests(): void {
  grants.clear()
}
