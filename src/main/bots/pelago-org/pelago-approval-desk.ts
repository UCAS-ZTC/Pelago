// Brings each approval request to whoever answers it: the employee's manager where a manager may, otherwise
// the owner. A manager who cannot be reached or does not answer never holds a request back.
import type { Bot } from '../../../shared/bot-types'
import {
  managerMayAnswer,
  managersForRequest,
  type ManagedRequest
} from '../../../shared/ztc-bots/pelago-approval-managers'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { buildApprovalRequestPrompt } from './pelago-approval-request-prompt'
import { buildApprovalWakeMessageId } from './pelago-delegation-wake-guard'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MINUTE_MS = 60_000
/** An employee stands still until this is answered. */
export const WORK_ANSWER_MS = 10 * MINUTE_MS
/** Nothing waits for a memory note. */
export const NOTES_ANSWER_MS = 120 * MINUTE_MS
const MIN_ANSWER_MS = MINUTE_MS

export type ApprovalDeskDeps = {
  store: () => PelagoOrgRemote
  listBots: () => readonly Bot[]
  listDepartments: () => Promise<readonly PelagoDepartmentRecord[]>
  readPolicy: () => Promise<PelagoGovernancePolicy>
  send: (
    bot: Bot,
    sessionId: string | null,
    prompt: string,
    messageId: string,
    delivery: 'queue' | 'now'
  ) => Promise<{ delivered: boolean }>
  isTurnRunning: (sessionId: string) => boolean
  /** Takes back a message the manager has not read yet. */
  withdraw: (bot: Bot, sessionId: string | null, proposalId: string) => Promise<unknown>
  /** The requests a manager read in one turn of theirs, by id. */
  requestsOfTurn: (sessionId: string, turnId: string) => Promise<ReadonlySet<string>>
  /** Called when a request begins to wait for the owner. */
  askOwner: (proposal: PelagoGovernanceProposalRecord, silent: boolean) => void
  changed: () => void
}

type OpenRequest = {
  proposal: PelagoGovernanceProposalRecord
  managerBotId: string
  sessionId: string | null
  silent: boolean
  askedAt: number
  isSecondAsk: boolean
  timer: ReturnType<typeof setTimeout>
}

/** An employee waits for it in the middle of their work. */
const standsStill = ({ action }: Pick<PelagoGovernanceProposalRecord, 'action'>): boolean =>
  isPelagoExecutionGovernanceAction(action) || action === 'approval.matter_request'

export class PelagoApprovalDesk {
  private readonly open = new Map<string, OpenRequest>()
  private disposed = false

  constructor(private readonly deps: ApprovalDeskDeps) {}

  private async managersFor(request: ManagedRequest): Promise<Bot[]> {
    // Most requests are the owner's whatever the settings say; those read nothing.
    if (!managerMayAnswer(request, 'balanced')) {
      return []
    }
    const [policy, departments, task] = await Promise.all([
      this.deps.readPolicy(),
      this.deps.listDepartments(),
      request.delegationId ? this.deps.store().getDelegation(request.delegationId) : null
    ])
    return managersForRequest({
      request,
      bots: this.deps.listBots(),
      departments,
      policy,
      taskIssuerBotId: task?.issuerBotId ?? null
    })
  }

  /** The manager a new request goes to; null means the owner. */
  async managerIdFor(request: ManagedRequest): Promise<string | null> {
    const managers = await this.managersFor(request).catch(() => [])
    return managers[0]?.id ?? null
  }

  /** Whether this employee may still answer it: the line, the task or the mode may have changed meanwhile. */
  async mayAnswer(request: ManagedRequest, botId: string): Promise<boolean> {
    const managers = await this.managersFor(request).catch(() => [])
    return managers.some((bot) => bot.id === botId)
  }

  /** Puts a waiting request in front of its manager. */
  async ask(
    proposal: PelagoGovernanceProposalRecord,
    options: { silent: boolean; firstAskedAt?: number }
  ): Promise<void> {
    const { proposalId, approverBotId } = proposal
    const manager = this.deps.listBots().find((bot) => bot.id === approverBotId)
    if (this.disposed || !approverBotId) {
      return
    }
    try {
      const [latest, task] = await Promise.all([
        this.deps.store().getProposal(proposalId),
        proposal.delegationId ? this.deps.store().getDelegation(proposal.delegationId) : null
      ])
      if (latest?.status !== 'pending' || latest.approverBotId !== approverBotId) {
        return
      }
      // The chat the task was given in knows most about it.
      const sessionId =
        task && task.issuerBotId === approverBotId ? (task.issuerSessionId ?? null) : null
      const isSecondAsk = options.firstAskedAt !== undefined
      this.track(proposal, { sessionId, silent: options.silent, isSecondAsk }, options.firstAskedAt ?? Date.now())
      // Behind a running turn it could wait for ever: a manager saw that somebody waited for their yes, looked for the
      // request everywhere, and in the end stood still themselves before a command that needed the owner.
      const chat = sessionId ?? manager?.chatSessionId
      const isMidTurn = standsStill(proposal) && Boolean(chat) && this.deps.isTurnRunning(chat!)
      const sent = manager
        ? await this.deps.send(
            manager,
            sessionId,
            buildApprovalRequestPrompt(
              proposal,
              task?.title ?? null,
              manager.agent,
              sessionId ?? manager.chatSessionId,
              { isSecondAsk, isMidTurn }
            ),
            buildApprovalWakeMessageId(proposalId, manager.id, Date.now()),
            isMidTurn ? 'now' : 'queue'
          )
        : null
      if (sent?.delivered) {
        return
      }
    } catch (error) {
      console.warn(`[pelago-org] could not ask ${approverBotId} about ${proposalId}`, error)
    }
    await this.passOn(proposal, null)
  }

  private track(
    proposal: PelagoGovernanceProposalRecord,
    entry: Pick<OpenRequest, 'sessionId' | 'silent' | 'isSecondAsk'>,
    askedAt: number
  ): void {
    this.forget(proposal.proposalId)
    const allowed = standsStill(proposal) ? WORK_ANSWER_MS : NOTES_ANSWER_MS
    const timer = setTimeout(
      () => void this.passOn(proposal, null, { toOwner: true }),
      Math.min(allowed, Math.max(MIN_ANSWER_MS, askedAt + allowed - Date.now()))
    )
    timer.unref?.()
    this.open.set(proposal.proposalId, {
      ...entry,
      proposal,
      managerBotId: proposal.approverBotId!,
      askedAt,
      timer
    })
  }

  private forget(proposalId: string): OpenRequest | undefined {
    const entry = this.open.get(proposalId)
    if (entry) {
      clearTimeout(entry.timer)
      this.open.delete(proposalId)
    }
    return entry
  }

  /** Ends the wait for a manager; a message they have not read yet is taken back. */
  settled(proposalId: string): void {
    const entry = this.forget(proposalId)
    const manager = entry && this.deps.listBots().find((bot) => bot.id === entry.managerBotId)
    if (manager) {
      void this.deps.withdraw(manager, entry.sessionId, proposalId).catch(() => undefined)
    }
  }

  /** A turn of a manager is over. What they read in it and left unanswered is put to them once more at once, and goes on
   *  to whoever is above them if they leave it again: one manager forgot a request when the owner broke in with a
   *  change, and the employee stood still until the clock ran out. */
  async managerTurnFinished(turn: { botId: string; sessionId: string; turnId: string }): Promise<void> {
    const waiting = [...this.open.values()].filter(
      ({ managerBotId, proposal }) => managerBotId === turn.botId && standsStill(proposal)
    )
    const read = waiting.length > 0 ? await this.deps.requestsOfTurn(turn.sessionId, turn.turnId) : null
    for (const entry of waiting) {
      const { proposal, silent, askedAt } = entry
      if (!read?.has(proposal.proposalId) || this.open.get(proposal.proposalId) !== entry) {
        continue
      }
      await (entry.isSecondAsk ? this.passOn(proposal, null) : this.ask(proposal, { silent, firstAskedAt: askedAt }))
    }
  }

  /** Gives the request to the next manager up, or to the owner when there is none. Returns whom it waits for
   *  now; undefined when it was answered or passed on meanwhile. */
  async passOn(
    proposal: PelagoGovernanceProposalRecord,
    note: string | null,
    options: { toOwner?: boolean } = {}
  ): Promise<Bot | null | undefined> {
    const from = proposal.approverBotId
    if (!from || this.disposed) {
      return undefined
    }
    const managers = options.toOwner ? [] : await this.managersFor(proposal).catch(() => [])
    const at = managers.findIndex((bot) => bot.id === from)
    const next = at === -1 ? null : (managers[at + 1] ?? null)
    const passed = await this.deps
      .store()
      .passProposalOn({ proposalId: proposal.proposalId, from, to: next?.id ?? null, note })
    if (!passed) {
      return undefined
    }
    const silent = this.open.get(proposal.proposalId)?.silent ?? true
    this.settled(proposal.proposalId)
    this.deps.changed()
    if (next) {
      void this.ask(passed, { silent })
    } else {
      this.deps.askOwner(passed, silent)
    }
    return next
  }

  /** After a start: the clocks run on, and requests of a manager who is gone move on. */
  async resume(): Promise<void> {
    const waiting = await this.deps.store().listManagerProposals()
    const active = new Set(this.deps.listBots().flatMap((bot) => (bot.paused ? [] : [bot.id])))
    for (const proposal of waiting) {
      if (active.has(proposal.approverBotId ?? '')) {
        this.track(proposal, { sessionId: null, silent: true, isSecondAsk: false }, proposal.createdAt)
      } else {
        await this.passOn(proposal, null)
      }
    }
  }

  async managerUnavailable(botId: string): Promise<void> {
    const waiting = await this.deps.store().listManagerProposals()
    for (const proposal of waiting.filter((entry) => entry.approverBotId === botId)) {
      await this.passOn(proposal, null)
    }
  }

  dispose(): void {
    this.disposed = true
    for (const proposalId of this.open.keys()) {
      this.forget(proposalId)
    }
  }
}
