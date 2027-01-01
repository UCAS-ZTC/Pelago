// Stops a matter: a task with all that was handed on from it, at every depth, and all they have open. From the top
// down: first every task is closed, so that nobody hands out anything new; then their chats and programs end; then
// runs, sheets, questions, requests and reminders. Each step can fail alone. Until it is through, the topmost task
// carries a mark, and the next start of the app finishes what was left.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  MATTER_STOP_KEY,
  OPEN_TASK_STATUSES,
  matterStopMarkOf,
  withResultField,
  type MatterStopItem,
  type MatterStopMark,
  type MatterStopPreview,
  type MatterStopResult
} from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { revokeMatterRequestGrantsForDelegation } from './pelago-matter-request-grants'
import { tellTaskStopped, tellWhoWorked } from './pelago-matter-stop-notices'
import { outsideEffectsOf } from './pelago-matter-outside-effects'
import type { MatterLock, MatterStopInput, MatterStopPorts, MatterWork } from './pelago-matter-stop-types'

/** Also closed with a stopped matter: a report nobody will look at any more, and a failure that could still be made up. */
const CLOSABLE_STATUSES: readonly PelagoDelegationStatus[] = [...OPEN_TASK_STATUSES, 'submitted', 'failed']
/** Something handed out meanwhile is found in the next round. */
const MAX_ROUNDS = 12
const IN_FLIGHT_MS = 5_000

export type { MatterLock, MatterStopInput }

type Task = PelagoDelegationRecord

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class MatterStopping {
  private readonly failed = new Map<string, MatterStopItem>()
  /** Their record could not be changed; their chats end all the same. */
  private readonly unclosed = new Map<string, Task>()
  private readonly kept = new Map<string, MatterStopItem>()
  private readonly stopped = new Map<string, MatterStopItem>()
  private readonly names: ReadonlyMap<string, string>
  private readonly closable: readonly PelagoDelegationStatus[]

  constructor(
    private readonly deps: PelagoSupervisorDeps,
    private readonly ports: MatterStopPorts,
    private readonly input: MatterStopInput
  ) {
    this.names = new Map(deps.listBots().map((bot) => [bot.id, bot.name]))
    this.closable = input.belowOnly ? OPEN_TASK_STATUSES : CLOSABLE_STATUSES
  }

  private get reason(): string {
    return this.input.reason?.trim() || 'The matter was stopped.'
  }

  private nameOf = (botId: string | null | undefined): string | undefined =>
    botId ? this.names.get(botId) : undefined

  private itemOf = (task: Task): MatterStopItem => {
    const who = this.nameOf(task.assigneeBotId)
    return { kind: 'task', id: task.delegationId, title: task.title, ...(who ? { who } : {}) }
  }

  /** Closed by this stop, now or before a restart. */
  private isOurs = (task: Task): boolean =>
    task.status === 'canceled' && (task.settledAt ?? 0) >= this.input.at

  /** No task above it ends with it, so it says itself that a stop began. */
  private isOnTop = (task: Task): boolean =>
    !task.parentDelegationId || this.input.tasks?.includes(task.delegationId) === true

  private ownChats(tasks: readonly Task[]): string[] {
    const { root, belowOnly, chats = [] } = this.input
    const ids = [
      ...(root?.assigneeSessionId && !belowOnly ? [root.assigneeSessionId] : []),
      ...chats,
      ...tasks.flatMap((task) => task.assigneeSessionId ?? [])
    ]
    return [...new Set(ids)].filter((id) => !this.ports.isSharedChat(id))
  }

  /** Every task below, also one handed out from a chat of the matter after that chat's own task was handed in. */
  async tasksBelow(): Promise<Task[]> {
    const store = this.deps.store()
    const { root, chats = [] } = this.input
    const top = root ? [root.delegationId] : []
    const named = await Promise.all((this.input.tasks ?? []).map((id) => store.getDelegation(id)))
    const found = new Map(named.flatMap((task) => (task ? [[task.delegationId, task] as const] : [])))
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = found.size
      const from = [...top, ...[...found.values()].filter(this.isOnTop).map((task) => task.delegationId)]
      const below = from.length > 0 ? await store.listTasksBelow(from) : []
      below.forEach((task) => found.set(task.delegationId, task))
      const matter = [...found.values()]
      const since = Math.min(root?.createdAt ?? Infinity, ...matter.map((task) => task.createdAt))
      const own = this.ownChats(matter.filter((task) => task.status !== 'accepted'))
      const loose = own.length > 0
        ? await store.listLooseTasksOfChats(own, chats.length > 0 || !Number.isFinite(since) ? 0 : since)
        : []
      loose
        .filter((task) => !top.includes(task.delegationId))
        .forEach((task) => found.set(task.delegationId, task))
      if (found.size === before) {
        break
      }
    }
    return [...found.values()]
  }

  private async closeTask(task: Task, now: number): Promise<Task | null> {
    // Before the record says so: whoever runs in that chat must not hand anything out in between.
    if (task.assigneeSessionId && !this.ports.isSharedChat(task.assigneeSessionId)) {
      this.ports.closeChat(task.assigneeSessionId)
    }
    try {
      const closed = await this.deps.store().updateDelegation(
        task.delegationId,
        { status: 'canceled', feedback: this.input.reason?.trim() || null, settledAt: this.input.at, lastActivityAt: now, reviewWatchJson: null },
        now,
        this.closable
      )
      if (closed) {
        if (!this.input.root && this.isOnTop(closed)) {
          await this.beginOnTop(closed, now)
        }
        const item = this.itemOf(closed)
        ;(task.status === 'submitted' ? this.kept : this.stopped).set(item.id, item)
        this.failed.delete(item.id)
      }
      return closed
    } catch (error) {
      console.warn(`[pelago-org] could not stop ${task.delegationId}:`, message(error))
      this.failed.set(task.delegationId, this.itemOf(task))
      this.unclosed.set(task.delegationId, task)
      return null
    }
  }

  /** Without a task that stands for the whole stop, each topmost one carries the mark; nobody is told that their batch is through. */
  private async beginOnTop(task: Task, now: number): Promise<void> {
    const { at, by, keepsReminders } = this.input
    const store = this.deps.store()
    const mark: MatterStopMark = { at, byBotId: by?.id ?? null, done: false, ...(keepsReminders ? { keepsReminders } : {}) }
    await store.updateDelegation(
      task.delegationId,
      { resultJson: withResultField(task.resultJson, MATTER_STOP_KEY, mark), lastActivityAt: task.lastActivityAt },
      now,
      ['canceled']
    )
    if (task.batchId) {
      const { batchId, issuerBotId, parentDelegationId } = task
      await store.claimBatchNotification({ batchId, issuerBotId, parentDelegationId, now })
    }
  }

  private async endChat(sessionId: string, task: Task | null): Promise<void> {
    const outcome = await this.ports
      .stopChat(sessionId, task?.delegationId ?? null)
      .catch((): 'running' => 'running')
    // In a shared chat only the owner can end what runs there: say so while something does.
    const isLeft =
      outcome === 'running' || (outcome === 'shared' && this.deps.isTurnRunning?.(sessionId) === true)
    const key = `chat:${sessionId}`
    if (isLeft) {
      this.failed.set(key, task ? this.itemOf(task) : { kind: 'subtask', id: sessionId, title: this.input.title ?? '' })
    } else {
      this.failed.delete(key)
    }
  }

  /** A hand-over, an answer or a retry that was under way when its task was closed may just have opened the chat again. */
  private async settleInFlight(task: Task): Promise<void> {
    const { lock } = this.input
    const look = async (): Promise<void> => {
      const latest = await this.deps.store().getDelegation(task.delegationId)
      const sessionId = latest?.assigneeSessionId
      if (sessionId && (sessionId !== task.assigneeSessionId || this.deps.isTurnRunning?.(sessionId) === true)) {
        await this.endChat(sessionId, latest)
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, IN_FLIGHT_MS)
    })
    await Promise.race([lock ? lock(task.delegationId, look) : look(), late])
      .catch(() => undefined)
      .finally(() => clearTimeout(timer))
  }

  private async stopWork(tasks: readonly Task[]): Promise<void> {
    const { root, belowOnly } = this.input
    const chats = [...new Set(this.ownChats(tasks).flatMap((id) => this.ports.chatsOf(id)))]
    const { work, unread } = await this.ports.listWork({
      delegationIds: [...(root && !belowOnly ? [root.delegationId] : []), ...tasks.map((task) => task.delegationId)],
      chats,
      reason: this.reason,
      keepsReminders: this.input.keepsReminders,
      nameOf: this.nameOf
    })
    unread.forEach((item) => this.failed.set(`unread:${item.kind}`, item))
    await Promise.all(
      work.map(async ({ item, stop }: MatterWork) => {
        const key = `${item.kind}:${item.id}`
        const isStopped = await stop().catch((error: unknown) => {
          console.warn(`[pelago-org] could not stop ${key}:`, message(error))
          return false
        })
        ;(isStopped ? this.stopped : this.failed).set(key, item)
        if (isStopped) {
          this.failed.delete(key)
        }
      })
    )
  }

  private async closeQuestions(task: Task, now: number): Promise<void> {
    const open = await this.deps
      .store()
      .listDelegationQuestions({ delegationId: task.delegationId, openOnly: true, limit: 50 })
      .catch(() => [])
    try {
      await closeAndWithdrawDelegationQuestions(this.deps, task.delegationId, 'canceled', 'delegation_canceled', now)
      for (const question of open) {
        const who = this.nameOf(question.askerBotId)
        this.stopped.set(`question:${question.questionId}`, {
          kind: 'question',
          id: question.questionId,
          title: question.questionText.slice(0, 120),
          ...(who ? { who } : {})
        })
      }
    } catch (error) {
      console.warn(`[pelago-org] could not close the questions of ${task.delegationId}:`, message(error))
      this.failed.set(`question:${task.delegationId}`, this.itemOf(task))
    }
  }

  async run(now: number): Promise<MatterStopResult> {
    const { root, belowOnly, chats = [] } = this.input
    const closed = new Map<string, Task>()
    const ended = new Set<string>()
    const ownRoot = root && !belowOnly ? root : null
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const below = await this.tasksBelow()
      below.filter(this.isOurs).forEach((task) => closed.set(task.delegationId, task))
      const open = below.filter((task) => this.closable.includes(task.status) && !this.failed.has(task.delegationId))
      for (const task of open) {
        const after = await this.closeTask(task, now)
        if (after) {
          closed.set(after.delegationId, after)
        }
      }
      const toEnd = new Map<string, Task | null>([
        ...chats.map((id) => [id, null] as const),
        ...[...(ownRoot ? [ownRoot] : []), ...closed.values(), ...this.unclosed.values()].flatMap((task) =>
          task.assigneeSessionId ? [[task.assigneeSessionId, task] as const] : []
        )
      ])
      const fresh = [...toEnd].filter(([id]) => !ended.has(id))
      fresh.forEach(([id]) => ended.add(id))
      await Promise.all(fresh.map(([id, task]) => this.endChat(id, task)))
      if (open.length === 0 && fresh.length === 0) {
        break
      }
    }
    const tasks = [...closed.values()]
    await Promise.all(tasks.map((task) => this.settleInFlight(task)))
    await this.stopWork([...tasks, ...this.unclosed.values()])
    for (const task of tasks) {
      revokeMatterRequestGrantsForDelegation(task.delegationId)
      await this.closeQuestions(task, now)
      if (this.stopped.has(task.delegationId) || this.kept.has(task.delegationId)) {
        await tellTaskStopped(this.deps, this.input, task)
      }
    }
    await tellWhoWorked(this.deps, this.ports, this.input, tasks)
    const result: MatterStopResult = {
      delegationId: root?.delegationId ?? '',
      title: this.input.title ?? root?.title ?? '',
      stopped: [...this.stopped.values()],
      kept: [...this.kept.values()],
      stillRunning: [...new Map([...this.failed.values()].map((item) => [`${item.kind}:${item.id}`, item])).values()],
      cannotTakeBack: await this.outsideEffects(tasks)
    }
    const marked = root ? [root] : tasks.filter(this.isOnTop)
    await Promise.all(marked.map((task) => this.finishMark(task, now, result.stillRunning.length === 0)))
    return result
  }

  async outsideEffects(tasks: readonly Task[]): Promise<MatterStopResult['cannotTakeBack']> {
    const { root } = this.input
    const ids = [...(root ? [root.delegationId] : []), ...tasks.map((task) => task.delegationId)]
    const audits = ids.length > 0 ? await this.deps.store().listMatterAudits(ids).catch(() => []) : []
    return outsideEffectsOf(audits)
  }

  private async finishMark({ delegationId }: Task, now: number, done: boolean): Promise<void> {
    const latest = await this.deps.store().getDelegation(delegationId).catch(() => null)
    const mark = latest && matterStopMarkOf(latest)
    if (latest && mark && mark.done !== done) {
      const next: MatterStopMark = { ...mark, done }
      await this.deps
        .store()
        .updateDelegation(
          delegationId,
          { resultJson: withResultField(latest.resultJson, MATTER_STOP_KEY, next), lastActivityAt: latest.lastActivityAt },
          now,
          [latest.status]
        )
        .catch(() => undefined)
    }
  }

  /** What a stop would reach; changes nothing. */
  async preview(): Promise<MatterStopPreview> {
    const { root } = this.input
    const below = await this.tasksBelow()
    const open = below.filter((task) => OPEN_TASK_STATUSES.includes(task.status))
    const chats = [...new Set(this.ownChats(open).flatMap((id) => this.ports.chatsOf(id)))]
    const { work } = await this.ports.listWork({
      delegationIds: [...(root ? [root.delegationId] : []), ...open.map((task) => task.delegationId)],
      chats,
      reason: '',
      nameOf: this.nameOf
    })
    return {
      delegationId: root?.delegationId ?? '',
      title: root?.title ?? '',
      // A sheet of the task itself is nothing below it; those of its parts end with them.
      below: [...open.map(this.itemOf), ...work.map(({ item }) => item).filter(({ kind }) => kind !== 'sheet')],
      cannotTakeBack: await this.outsideEffects(below)
    }
  }
}
