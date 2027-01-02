// Shared per-key lock and delegation Q&A / progress base class for PelagoDelegationSupervisor.
import {
  answerDelegationQuestion,
  recordDelegationProgress
} from './pelago-delegation-questions'
import { askDelegationQuestionNotesFirst } from './pelago-delegation-question-notes-first'
import {
  closeAndWithdrawPipelineQuestions,
  closeAndWithdrawPipelineStepQuestions,
  deliverPendingAnswersForBot,
  reconcileQuestionsOnStartup
} from './pelago-delegation-question-lifecycle'
import { followResumeWaits, giveUpCutWork } from './pelago-delegation-cut-work'
import type { MatterStopPreview } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { finishMatterStops, listTasksOfMatter, previewMatterStop, stopMatter } from './pelago-matter-stop-runtime'
import { remindOfOwnerWords } from './pelago-owner-words-reminder'
import { type OrderChangeInput, tellEveryoneOnOrder } from './pelago-order-change'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { MatterStopInput } from './pelago-matter-stop-types'

export class PelagoDelegationSupervisorBase {
  private readonly opLocks = new Map<string, Promise<unknown>>()

  constructor(protected readonly deps: PelagoSupervisorDeps) {}

  protected now = (): number => (this.deps.now ? this.deps.now() : Date.now())

  protected async withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.opLocks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
    this.opLocks.set(key, next)
    try {
      return await next
    } finally {
      if (this.opLocks.get(key) === next) {
        this.opLocks.delete(key)
      }
    }
  }

  protected lockDelegation = <T>(delegationId: string, fn: () => Promise<T>): Promise<T> =>
    this.withKeyLock(`del:${delegationId}`, fn)

  /** What stopping this task would stop besides it, and what it cannot undo. */
  previewStop = async (delegationId: string): Promise<MatterStopPreview> => {
    const root = await this.deps.store().getDelegation(delegationId)
    if (!root) {
      throw new Error(`Delegation not found: ${delegationId}`)
    }
    return previewMatterStop(this.deps, root, this.now())
  }

  /** The tasks that page and stop of a matter agree on. */
  tasksOfMatter = (of: Parameters<typeof listTasksOfMatter>[1]) => listTasksOfMatter(this.deps, of)

  /** Stops what these chats work on and everything handed on from them, as when a workflow run is stopped. */
  stopWorkOfChats = (
    input: Pick<MatterStopInput, 'tasks' | 'keepsReminders' | 'reason'> & { chats: readonly string[]; title: string }
  ) => stopMatter(this.deps, { at: this.now(), by: null, lock: this.lockDelegation, ...input })

  finishMatterStops = (ensureChatHost?: () => Promise<unknown>, now = this.now()) =>
    finishMatterStops(this.deps, now, this.lockDelegation, ensureChatHost)

  /** The owner does not want the cut work of these chats resumed. */
  giveUpCutWork = (sessionIds: readonly string[]) => giveUpCutWork(this.deps, sessionIds, this.lockDelegation, this.now())

  followResumeWaits = (delegationIds: readonly string[]) => followResumeWaits(this.deps, delegationIds, this.now())

  askQuestion = (input: Parameters<typeof askDelegationQuestionNotesFirst>[2]) =>
    this.withKeyLock(
      input.questionId
        ? `q:${input.questionId}`
        : input.delegationId
          ? `del:${input.delegationId}`
          : `ask:${input.callerSessionId ?? input.callerBot?.id ?? 'owner'}`,
      () => askDelegationQuestionNotesFirst(this.deps, this.now(), input)
    )

  answerQuestion = (input: Parameters<typeof answerDelegationQuestion>[2]) =>
    this.withKeyLock(`q:${input.questionId}`, () =>
      answerDelegationQuestion(this.deps, this.now(), input)
    )

  recordProgress = (input: Parameters<typeof recordDelegationProgress>[2]) =>
    this.withKeyLock(
      input.delegationId ? `del:${input.delegationId}` : `prog:${input.callerBot.id}`,
      () => recordDelegationProgress(this.deps, this.now(), input)
    )

  /** A change of an order people are already at work on: saved with it and told to all of them at once. */
  changeOrder = (input: OrderChangeInput) =>
    this.withKeyLock(`change:${input.callerBot.id}`, () =>
      tellEveryoneOnOrder(this.deps, this.now(), input)
    )

  /** The owner wrote something, the turn has ended, and those at work on it have heard nothing. */
  remindOfOwnerWords = (input: Parameters<typeof remindOfOwnerWords>[2]) =>
    remindOfOwnerWords(this.deps, this.now(), input)

  reconcileQuestionsOnStartup = (now = this.now()) =>
    this.withKeyLock('sweep:questions', () => reconcileQuestionsOnStartup(this.deps, now))

  closePipelineQuestions = (
    pipelineRunId: string,
    status: 'canceled' | 'closed',
    reason: string,
    now = this.now()
  ) => closeAndWithdrawPipelineQuestions(this.deps, pipelineRunId, status, reason, now)

  closePipelineStepQuestions = (
    pipelineRunId: string,
    pipelineStepId: string,
    status: 'canceled' | 'closed',
    reason: string,
    now = this.now()
  ) =>
    closeAndWithdrawPipelineStepQuestions(
      this.deps,
      pipelineRunId,
      pipelineStepId,
      status,
      reason,
      now
    )

  deliverPendingAnswersForBot = (botId: string, now = this.now()) =>
    this.withKeyLock(`resume:${botId}`, () => deliverPendingAnswersForBot(this.deps, botId, now))
}
