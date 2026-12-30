// End-to-end execution of `approval_request` / `pelago bot approval request`:
// validates safety floor & real blocking gate/tool, creates a manager-first -> owner proposal,
// awaits the decision, records a task-scoped grant on approval, and tells the employee why on rejection.
import { randomUUID } from 'node:crypto'
import type { PelagoApprovalNotice } from '../../../shared/agent-session/journal/pelago-approval-notice'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  PELAGO_MATTER_REQUEST_ACTION,
  readMatterRequestPayload,
  type PelagoMatterRequestKind,
  type PelagoMatterRequestPayload
} from '../../../shared/ztc-bots/pelago-matter-request-contract'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import {
  approvalDecisionNotice,
  buildApprovalNoticeMetadata,
  managerWaitNotice
} from '../../pelago-direct/pelago-direct-exec-approval-notices'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  registerExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'
import { resolveApprovalMatter } from './pelago-matter-approval-grants'
import {
  findMatterRequestGrant,
  recordMatterRequestGrant
} from './pelago-matter-request-grants'
import { matterRequestHardFloorRefusal } from './pelago-matter-request-safety'
import { verifyMatterRequestTarget } from './pelago-matter-request-verify'
import { scheduledTaskOfChat } from './pelago-unattended-work'

export type MatterRequestAsker = {
  bot: Bot
  sessionId: string
  actsForOwner: boolean
  signal?: AbortSignal
  onNotice?: (text: string, notice?: PelagoApprovalNotice) => void
}

export type MatterRequestArgs = {
  kind: string
  what: string
  why: string
}

function normalizeKind(raw: string): PelagoMatterRequestKind {
  const cleaned = raw.trim().toLowerCase().replace(/_/g, '-')
  if (cleaned === 'skip-step' || cleaned === 'use-tool') {
    return cleaned
  }
  throw new InvalidArgumentError('kind must be "skip-step" or "use-tool".')
}

/** Unreadable run records leave the request with the owner. */
function readScheduledTask(
  runtime: OrcaRuntimeService,
  sessionId: string,
  botId: string
): string | null {
  try {
    return scheduledTaskOfChat(runtime, sessionId, botId)
  } catch {
    return null
  }
}

export async function requestMatterApprovalForEmployee(
  runtime: OrcaRuntimeService,
  asker: MatterRequestAsker,
  args: MatterRequestArgs
): Promise<string> {
  const kind = normalizeKind(args.kind)
  const what = args.what.trim()
  const why = args.why.trim()
  if (!what) {
    throw new InvalidArgumentError('what is required: name the step or tool you are requesting.')
  }
  if (!why) {
    throw new InvalidArgumentError('why is required: explain briefly why this task needs it.')
  }

  const floorRefusal = matterRequestHardFloorRefusal({
    kind,
    what,
    why,
    actsForOwner: asker.actsForOwner
  })
  if (floorRefusal) {
    throw new Error(floorRefusal)
  }

  const mainSessionId = mainSessionOf(asker.sessionId)
  const verified = await verifyMatterRequestTarget(runtime, {
    bot: asker.bot,
    mainSessionId,
    kind,
    what
  })
  if (!verified.ok) {
    return verified.message
  }

  const defaults = await readZtcSharedDefaults().catch(() => null)
  // Fail closed when company settings cannot be read: never silently relax into `balanced`.
  const governancePolicy = defaults?.governancePolicy ?? 'approval'
  const matter = (await resolveApprovalMatter(runtime, mainSessionId)) ?? {
    matterKey: `chat:${mainSessionId}`
  }

  const existing = findMatterRequestGrant({
    actorBotId: asker.bot.id,
    sessionId: mainSessionId,
    matterKey: matter.matterKey,
    taskKey: matter.taskKey,
    delegationId: verified.delegationId,
    pipelineRunId: verified.pipelineRunId,
    boundary: verified.boundary,
    targetKind: verified.targetKind,
    canonicalTarget: verified.canonicalTarget,
    governancePolicy
  })
  if (existing) {
    return `Already approved (${existing.proposalId}) for ${verified.displayTarget} on this task. You may proceed now.`
  }

  const secrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const cleanWhat = scrubDirectToolText(what, secrets).slice(0, 200)
  const cleanWhy = scrubDirectToolText(why, secrets).slice(0, 400)
  const scheduledTask = verified.delegationId
    ? null
    : readScheduledTask(runtime, mainSessionId, asker.bot.id)
  const payload: PelagoMatterRequestPayload = {
    kind: 'matter_request',
    requestKind: kind,
    boundary: verified.boundary,
    targetKind: verified.targetKind,
    canonicalTarget: verified.canonicalTarget,
    displayTarget: verified.displayTarget,
    what: cleanWhat,
    why: cleanWhy,
    sessionId: asker.sessionId,
    ...(mainSessionId === asker.sessionId ? {} : { mainSessionId }),
    matterKey: matter.matterKey,
    ...(matter.taskKey ? { taskKey: matter.taskKey } : {}),
    delegationId: verified.delegationId,
    pipelineRunId: verified.pipelineRunId,
    ...(scheduledTask ? { scheduledTask: scrubDirectToolText(scheduledTask, secrets).slice(0, 160) } : {}),
    ...(verified.gateKind ? { gateKind: verified.gateKind } : {}),
    ...(verified.missedCheck ? { missedCheck: verified.missedCheck } : {}),
    ...(verified.workflowName
      ? { workflowName: scrubDirectToolText(verified.workflowName, secrets).slice(0, 160) }
      : {}),
    ...(verified.stepInstructions
      ? { stepInstructions: scrubDirectToolText(verified.stepInstructions, secrets).slice(0, 1500) }
      : {}),
    governancePolicy,
    ...(verified.ownerOnlyApproval ? { ownerOnlyApproval: true } : {})
  }

  const summary =
    kind === 'skip-step'
      ? `Skip ${verified.displayTarget}`
      : `Use ${verified.displayTarget} for this task`
  const proposalId = `P-${randomUUID().slice(0, 8)}`
  const waiter = registerExecutionApprovalWaiter({
    proposalId,
    sessionId: asker.sessionId,
    botId: asker.bot.id,
    action: PELAGO_MATTER_REQUEST_ACTION,
    fingerprint: `${verified.boundary}:${verified.targetKind}:${verified.canonicalTarget}`,
    delegationId: verified.delegationId,
    ...(asker.signal ? { signal: asker.signal } : {})
  })

  let created: PelagoGovernanceProposalRecord | undefined
  try {
    created = await runtime.pelagoOrg.createProposal({
      proposalId,
      actorBotId: asker.bot.id,
      actorBotName: asker.bot.name,
      delegationId: verified.delegationId,
      action: PELAGO_MATTER_REQUEST_ACTION,
      targetId: verified.displayTarget,
      summary,
      reason: cleanWhy,
      payloadJson: JSON.stringify(payload)
    })
  } catch (error) {
    waiter.cancel()
    throw error
  }

  const boundaryTarget =
    verified.targetKind === 'tool_web' || verified.targetKind === 'tool_browser'
      ? 'web'
      : /"([^"]+)"/.exec(verified.displayTarget)?.[1]?.trim() || verified.displayTarget
  const noticeMeta = buildApprovalNoticeMetadata({
    purpose: cleanWhy,
    boundary: verified.boundary,
    boundaryTarget,
    boundaryDetail: {
      actionKind: verified.boundary === 'skip_step' ? 'skip_step' : 'outside_tool',
      target: boundaryTarget
    },
    extraSecrets: secrets
  })
  const waitingManagerName = created?.approverBotId
    ? (runtime.bots.list().find((b) => b.id === created.approverBotId)?.name ?? created.approverBotId)
    : null
  const waitText = waitingManagerName
    ? managerWaitNotice(waitingManagerName, { action: PELAGO_MATTER_REQUEST_ACTION, summary })
    : `Waiting for Founder approval (${PELAGO_MATTER_REQUEST_ACTION}): ${summary}.`
  asker.onNotice?.(waitText, { proposalId, state: 'waiting', ...noticeMeta })

  const answer = await waiter.promise
  const deciderName = answer.managerBotId
    ? (runtime.bots.list().find((b) => b.id === answer.managerBotId)?.name ?? answer.managerBotId)
    : undefined
  const approverLabel = deciderName ? `Your manager ${deciderName}` : 'The owner'

  if (answer.interrupted) {
    return `Your request (${proposalId}) was interrupted before a decision was made.`
  }
  const decidedText = approvalDecisionNotice({
    approved: answer.approved,
    managerName: deciderName,
    action: PELAGO_MATTER_REQUEST_ACTION,
    summary
  })
  if (!answer.approved) {
    asker.onNotice?.(decidedText, {
      proposalId,
      state: 'rejected',
      ...(deciderName ? { deciderName } : {}),
      ...noticeMeta
    })
    const reasonSuffix = answer.note?.trim() ? `: ${answer.note.trim()}` : ' (no reason given)'
    throw new Error(`${approverLabel} rejected your request (${proposalId})${reasonSuffix}.`)
  }
  asker.onNotice?.(decidedText, {
    proposalId,
    state: 'approved',
    ...(deciderName ? { deciderName } : {}),
    ...noticeMeta
  })
  const noteSuffix = answer.note?.trim() ? ` Note: ${answer.note.trim()}.` : ''
  return `${approverLabel} approved your request (${proposalId}) for ${verified.displayTarget}.${noteSuffix} Valid only for this step/tool on the current task; expires when the task ends.`
}

/** Applies an approved `approval.matter_request` proposal, grants the scoped exception, and wakes the waiting tool call. */
export async function applyApprovedMatterRequest(
  _runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord
): Promise<{ beforeJson: string | null; afterJson: string; auditTargetId: string }> {
  const payload = readMatterRequestPayload(proposal.payloadJson)
  if (!payload) {
    throw new InvalidArgumentError('Invalid matter approval request payload.')
  }
  const grant = recordMatterRequestGrant({
    proposalId: proposal.proposalId,
    actorBotId: proposal.actorBotId,
    sessionId: payload.mainSessionId ?? payload.sessionId,
    matterKey: payload.matterKey,
    taskKey: payload.taskKey,
    delegationId: payload.delegationId ?? proposal.delegationId ?? null,
    pipelineRunId: payload.pipelineRunId ?? null,
    boundary: payload.boundary,
    targetKind: payload.targetKind,
    canonicalTarget: payload.canonicalTarget,
    governancePolicy: payload.governancePolicy,
    approvedByBotId: proposal.approverBotId ?? null
  })
  resolveExecutionApprovalWaiter(proposal.proposalId, {
    approved: true,
    note: proposal.decisionNote ?? null,
    ...(proposal.approverBotId ? { managerBotId: proposal.approverBotId } : {})
  })
  return {
    beforeJson: null,
    afterJson: JSON.stringify({
      boundary: payload.boundary,
      targetKind: payload.targetKind,
      canonicalTarget: payload.canonicalTarget,
      matterKey: payload.matterKey,
      expiresAt: grant.expiresAt
    }),
    auditTargetId: payload.canonicalTarget
  }
}
