// A manager's answer to a request that waits for them.
import type { Bot } from '../../../shared/bot-types'
import { managerMayAnswer } from '../../../shared/ztc-bots/pelago-approval-managers'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesOfProposal } from '../../../shared/ztc-bots/pelago-memory-notes'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

export type ManagerAnswer = {
  proposalId: string
  decision: 'approve' | 'reject' | 'pass_up'
  /** Notes to keep, counted from 1 as the manager read them; absent means all. */
  keep?: readonly number[]
  /** Also approves later ordinary steps of the same employee's task. */
  wholeTask?: boolean
  note?: string
}

async function requestFor(
  runtime: OrcaRuntimeService,
  manager: Bot,
  proposalId: string
): Promise<PelagoGovernanceProposalRecord> {
  const proposal = await runtime.pelagoOrg.getProposal(proposalId)
  if (!proposal) {
    throw new InvalidArgumentError(`There is no request ${proposalId}.`)
  }
  if (proposal.status !== 'pending') {
    throw new InvalidArgumentError(
      `Request ${proposalId} is already ${proposal.status}. Nothing is left to do.`
    )
  }
  if (proposal.approverBotId !== manager.id || proposal.actorBotId === manager.id) {
    throw new InvalidArgumentError(
      `Request ${proposalId} does not wait for you; someone else answers it now.`
    )
  }
  return proposal
}

/** Passes a request on and says who has it now. */
async function passUp(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  note: string | null
): Promise<Record<string, unknown>> {
  const next = await runtime.pelagoOrg.approvals.passOn(proposal, note)
  return next === undefined
    ? { ok: false, message: 'Someone answered this request meanwhile.' }
    : { ok: true, passed_to: next?.name ?? 'the owner' }
}

export async function answerApprovalAsManager(
  runtime: OrcaRuntimeService,
  manager: Bot,
  answer: ManagerAnswer
): Promise<Record<string, unknown>> {
  const proposal = await requestFor(runtime, manager, answer.proposalId)
  const note = answer.note?.trim() || null
  if (answer.decision === 'pass_up') {
    return passUp(runtime, proposal, note && `${manager.name}: ${note}`)
  }
  // The owner may have changed the company's mode since the manager was asked.
  const policy =
    (await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval'
  if (!managerMayAnswer(proposal, policy)) {
    return passUp(runtime, proposal, null)
  }
  if (answer.decision === 'reject' && !note) {
    throw new InvalidArgumentError('Say in `note` why you refuse, so the employee can go on.')
  }
  const notes = memoryNotesOfProposal(proposal)
  const keep = notes.length > 0 ? answer.keep : undefined
  if (keep?.some((number) => number < 1 || number > notes.length)) {
    throw new InvalidArgumentError(`\`keep\` takes the numbers 1 to ${notes.length} of the notes.`)
  }
  const outcome = await decideAndApplyPelagoProposal(runtime, {
    proposalId: proposal.proposalId,
    decision: answer.decision === 'approve' ? 'approved' : 'rejected',
    note,
    origin: 'manager',
    managerBotId: manager.id,
    ...(keep && keep.length > 0 ? { keep: keep.map((number) => number - 1) } : {}),
    ...(answer.wholeTask && notes.length === 0 ? { scope: 'matter' as const } : {})
  })
  if (!outcome.ok) {
    throw new InvalidArgumentError(outcome.message)
  }
  return {
    ok: true,
    proposal_id: proposal.proposalId,
    status: outcome.proposal.status,
    ...(notes.length > 0 && answer.decision === 'approve'
      ? { notes_saved: keep?.length ? new Set(keep).size : notes.length }
      : {})
  }
}
