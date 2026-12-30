// Who answers a request: an employee's manager where Pelago can undo it or it is ordinary work inside a task
// the employee was given, the owner for everything else.
import type { Bot } from '../bot-types'
import {
  parsePelagoApprovalPayload,
  pelagoApprovalRequestKind
} from './pelago-approval-request-kind'
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from './pelago-governance-contract'
import { asksBySheet } from './pelago-governed-engines'
import { memoryNotesOf } from './pelago-memory-notes'
import { effectiveBotAuthority } from './pelago-org-authority'
import type { PelagoGovernancePolicy } from './pelago-org-schema'
import { ancestorBotsOf, findChiefBot } from './pelago-org-tree'

type Manager = Pick<Bot, 'id' | 'name' | 'agent' | 'paused' | 'org'>
export type ManagedRequest = Pick<
  PelagoGovernanceProposalRecord,
  'action' | 'targetId' | 'payloadJson' | 'actorBotId'
> & { delegationId?: string | null }

/** What a manager may answer:
 *  - work experience for a department's own memory, which its head can write without asking;
 *  - ordinary commands and file changes inside a task the employee was given or a scheduled task of theirs,
 *    a delete that can be undone among them;
 *  - a step to skip or a tool to borrow, inside such a task or a workflow.
 *  Deletes that cannot be undone, publishing, network, secrets, external tools, websites, scripts that run
 *  later, company-wide settings and a chat the owner is having with the employee always go to the owner, and
 *  so does every request while the owner chose to approve everything. */
export function managerMayAnswer(request: ManagedRequest, policy: PelagoGovernancePolicy): boolean {
  if (policy === 'approval') {
    return false
  }
  const payload = parsePelagoApprovalPayload(request.payloadJson)
  if (request.action === 'department.memory.set') {
    return payload?.op === 'append' && memoryNotesOf(payload).length > 0
  }
  const inDelegatedOrScheduledWork =
    Boolean(request.delegationId) || typeof payload?.scheduledTask === 'string'
  if (request.action === 'approval.matter_request' && payload?.kind === 'matter_request') {
    // What the owner asks for in the employee's own chat is nothing a manager knows about.
    return (
      payload.ownerOnlyApproval !== true &&
      (inDelegatedOrScheduledWork || typeof payload.pipelineRunId === 'string')
    )
  }
  const kind = pelagoApprovalRequestKind(request)
  return (
    payload?.kind === 'exec_approval' &&
    inDelegatedOrScheduledWork &&
    ((payload.matterScope === 'work' && kind !== 'build_script') || kind === 'external_read')
  )
}

function departmentHeads<T extends Manager>(
  bots: readonly T[],
  departments: readonly PelagoDepartmentRecord[],
  deptId: string
): T[] {
  const heads: T[] = []
  const seen = new Set<string>()
  let dept = departments.find((entry) => entry.deptId === deptId)
  while (dept && !seen.has(dept.deptId)) {
    seen.add(dept.deptId)
    const headId = dept.headBotId
    const head = headId ? bots.find((bot) => bot.id === headId) : undefined
    if (head) {
      heads.push(head)
    }
    const parentId: string | null | undefined = dept.parentDeptId
    dept = parentId ? departments.find((entry) => entry.deptId === parentId) : undefined
  }
  const chief = findChiefBot(bots, { activeOnly: true })
  return chief ? [...heads, chief] : heads
}

/** The managers who can answer this request, nearest first. Empty: the owner answers. Nobody answers a
 *  request of their own, and only employees with the answering tool are asked. */
export function managersForRequest<T extends Manager>(input: {
  request: ManagedRequest
  bots: readonly T[]
  departments: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  /** Who gave the task; asked first when they stand above the employee. */
  taskIssuerBotId?: string | null
}): T[] {
  const { request, bots, departments, policy } = input
  if (!managerMayAnswer(request, policy)) {
    return []
  }
  let chain: T[]
  if (request.action === 'department.memory.set') {
    chain = departmentHeads(bots, departments, request.targetId)
  } else {
    const above = ancestorBotsOf(bots, request.actorBotId, departments)
    const issuer = above.find((bot) => bot.id === input.taskIssuerBotId)
    chain = issuer ? [issuer, ...above.slice(above.indexOf(issuer) + 1)] : above
  }
  const seen = new Set<string>([request.actorBotId])
  return chain.filter((bot) => {
    if (seen.has(bot.id)) {
      return false
    }
    seen.add(bot.id)
    return (
      !bot.paused &&
      asksBySheet(bot.agent) &&
      effectiveBotAuthority(bot, policy).manageSubordinates
    )
  })
}
