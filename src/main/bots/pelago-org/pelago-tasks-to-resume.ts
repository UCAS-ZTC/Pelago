// Tasks nobody works on because the end of the app cut their work off, and only the owner's word takes it up again. Told
// from what is offered for resuming, never stored with the task; so it is over the moment the work goes on.
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { expandSessionLineageIds } from './pelago-session-lineage-ids'

const MAX_OPEN_TASKS = 1_000

export type TaskToResume = {
  task: PelagoDelegationRecord
  since: number
  /** The chats to resume for it. */
  sessionIds: string[]
  /** Who waits, when its own work does not but everything that is open below it does. */
  belowBotId: string | null
}
export type TasksToResume = ReadonlyMap<string, TaskToResume>
const NONE: TasksToResume = new Map()

/** Chats something is offered for, known until it changes; absent while nobody listens for changes. */
const offeredOf = new WeakMap<object, Promise<ReadonlySet<string>>>()
const watched = new WeakSet<object>()
/** Hosts that are just finding out which work they take up by themselves. */
const deciding = new WeakSet<object>()

function offeredChats(host: StructuredAgentSessionHost): Promise<ReadonlySet<string>> {
  const known = offeredOf.get(host)
  if (known) {
    return known
  }
  const read = host.restartResume.offeredCuts().then((cuts) => new Set(cuts.keys()))
  if (watched.has(host)) {
    offeredOf.set(host, read)
    read.catch(() => offeredOf.delete(host))
  }
  return read
}

/** Of these chats, those that stand still until the owner has them resumed, with the time they were cut off. */
export async function readChatsToResume(sessionIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
  const host = getStructuredAgentSessionHost()
  // A host stand-in of a test offers nothing.
  if (!host?.restartResume?.offeredCuts || deciding.has(host)) {
    return new Map()
  }
  const offered = await offeredChats(host)
  const asked = sessionIds.filter((id) => offered.has(id))
  if (asked.length === 0) {
    return new Map()
  }
  const waiting = await host.restartResume.waitingForPerson(asked)
  // Resumed, and only the answer that it was taken is missing.
  return new Map([...waiting].filter(([id]) => host.publishedWork(id)?.working !== true))
}

/** Each open task that stands still: its own chat waits, or all the open tasks below it do and it only waits for them. */
export function tasksStandingStill(
  tasks: readonly PelagoDelegationRecord[],
  chats: ReadonlyMap<string, number>,
  isWorking: (sessionId: string) => boolean
): TasksToResume {
  const below = new Map<string, PelagoDelegationRecord[]>()
  for (const task of tasks) {
    if (task.parentDelegationId) {
      below.set(task.parentDelegationId, [...(below.get(task.parentDelegationId) ?? []), task])
    }
  }
  const found = new Map<string, TaskToResume | null>()
  const look = (task: PelagoDelegationRecord): TaskToResume | null => {
    const known = found.get(task.delegationId)
    if (known !== undefined) {
      return known
    }
    // Two tasks that name each other as the one above do not go round here.
    found.set(task.delegationId, null)
    const own = expandSessionLineageIds(task.assigneeSessionId ?? '').find((id) => chats.has(id))
    // One that has not begun yet builds on another and stands still with it.
    const parts = (below.get(task.delegationId) ?? []).filter((part) => part.assigneeSessionId !== null).map(look)
    const still = parts.filter((part): part is TaskToResume => part !== null)
    const waits: TaskToResume | null = own
      ? { task, since: chats.get(own)!, sessionIds: [own], belowBotId: null }
      : still.length > 0 && still.length === parts.length && !isWorking(task.assigneeSessionId ?? '')
        ? {
            task,
            since: Math.min(...still.map((part) => part.since)),
            sessionIds: [...new Set(still.flatMap((part) => part.sessionIds))],
            belowBotId: still[0]!.belowBotId ?? still[0]!.task.assigneeBotId
          }
        : null
    found.set(task.delegationId, waits)
    return waits
  }
  return new Map(tasks.flatMap((task) => {
    const waits = look(task)
    return waits ? [[task.delegationId, waits] as const] : []
  }))
}

/** By the id of the task. Empty when it cannot be told: then the stored state stands. */
export async function readTasksToResume(runtime: Pick<OrcaRuntimeService, 'pelagoOrg'>): Promise<TasksToResume> {
  const host = getStructuredAgentSessionHost()
  try {
    if (!host?.restartResume?.offeredCuts || deciding.has(host) || (await offeredChats(host)).size === 0) {
      return NONE
    }
    const tasks = await runtime.pelagoOrg.listDelegations({
      statuses: PELAGO_ACTIVE_DELEGATION_STATUSES,
      limit: MAX_OPEN_TASKS
    })
    const chats = await readChatsToResume(tasks.flatMap((task) => expandSessionLineageIds(task.assigneeSessionId ?? '')))
    return chats.size === 0
      ? NONE
      : tasksStandingStill(tasks, chats, (id) => host.publishedWork(id)?.working === true)
  } catch (error) {
    console.warn('[pelago-org] could not tell which tasks wait to be resumed:', error)
    return NONE
  }
}

/** From the start of the chat host on: whoever shows tasks hears when work waits to be resumed or goes on again. */
export function watchTasksToResume(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg' | 'notifyBotsChanged'>,
  host: StructuredAgentSessionHost,
  launch: { waitForReservationIfStarted: () => Promise<void> }
): void {
  if (watched.has(host)) {
    return
  }
  watched.add(host)
  deciding.add(host)
  const warn = (error: unknown): void => console.warn('[pelago-org] tasks that wait to be resumed were not shown:', error)
  let shown: TasksToResume = NONE
  let running: Promise<void> | null = null
  let isStale = false
  const show = async (): Promise<void> => {
    do {
      isStale = false
      const now = await readTasksToResume(runtime)
      const changed = [...shown.keys(), ...now.keys()].filter((id) => !(shown.has(id) && now.has(id)))
      shown = now
      runtime.notifyBotsChanged({ kinds: ['org'] })
      await runtime.pelagoOrg.supervisor.followResumeWaits(changed).catch(warn)
    } while (isStale)
  }
  const showAgain = (): void => {
    offeredOf.delete(host)
    isStale = true
    running ??= show().catch(warn).finally(() => {
      running = null
    })
  }
  host.restartResume.onOffersChanged(showAgain)
  host.restartResume.onDismissed((dismissed) => {
    void runtime.pelagoOrg.supervisor.giveUpCutWork(dismissed.map(({ sessionId }) => sessionId)).catch(warn)
  })
  void launch.waitForReservationIfStarted().catch(warn).finally(() => {
    deciding.delete(host)
    showAgain()
  })
}
