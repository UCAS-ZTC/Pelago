// Shared per-key lock and delegation Q&A / progress base class for PelagoDelegationSupervisor.
import {
  answerDelegationQuestion,
  askDelegationQuestion,
  recordDelegationProgress
} from './pelago-delegation-questions'
import {
  closeAndWithdrawPipelineQuestions,
  closeAndWithdrawPipelineStepQuestions,
  deliverPendingAnswersForBot,
  reconcileQuestionsOnStartup
} from './pelago-delegation-question-lifecycle'
import { type OrderChangeInput, tellEveryoneOnOrder } from './pelago-order-change'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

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

  askQuestion = (input: Parameters<typeof askDelegationQuestion>[2]) =>
    this.withKeyLock(
      input.questionId
        ? `q:${input.questionId}`
        : input.delegationId
          ? `del:${input.delegationId}`
          : `ask:${input.callerSessionId ?? input.callerBot?.id ?? 'owner'}`,
      () => askDelegationQuestion(this.deps, this.now(), input)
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
