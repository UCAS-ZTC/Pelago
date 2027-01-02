// What goes on in the company without the owner having asked for it: runs of schedules and events, chats an event woke,
// and the tasks handed out from them. Told from records alone; where they leave a doubt it is the owner's work.
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isSharedEmployeeChat } from '../../bots/pelago-org/pelago-matter-chat-stop'
import { expandSessionLineageIds } from '../../bots/pelago-org/pelago-session-lineage-ids'
import type { ZtcEventDispatchWithContext } from '../../bots/ztc-events/ztc-events-dispatch-keyset'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { getAutomationRunContinuationMessages } from '../run-history/automation-run-watch-state'
import { firstWordsOfAPerson, readTurnsOfMessages } from './automation-run-chat-turns'

/** `input-required` waits for the owner and stays; nothing of it runs. */
export const ACTIVE_WORKFLOW_STATES = ['submitted', 'working'] as const
export const AUTOMATIC_WORKFLOW_TRIGGERS: ReadonlySet<string> = new Set(['schedule', 'event', 'a2a'])

const DAY_MS = 24 * 60 * 60 * 1_000
const WAKES_LOOKED_AT_MS = 7 * DAY_MS
const MAX_LEVELS = 64

/** A task nobody handed on, or whose chat no task belongs to, with the tasks below it somebody works on. */
export type OpenMatter = {
  top: PelagoDelegationRecord
  worked: PelagoDelegationRecord[]
  /** The chat it was handed out from, also as it was called before a /clear. */
  from: string[]
}

export type AutomaticWork = {
  title: string
  chat: string
  /** The chat was opened for it alone, and ends with it. */
  endsChat: boolean
  /** In a chat other work goes on in: its own turn runs now. */
  endsTurn: boolean
  /** Its prompts that still wait in that chat's queue. */
  queued: string[]
  /** Sub-agents started within these times are its own. */
  within: (at: number) => boolean
  /** The topmost tasks handed out from it. */
  tasks: string[]
  /** Its chat could not be read, so nothing in it is touched. */
  isUnread?: true
}

/** Something that began by itself, as its record tells it. */
type Beginning = {
  title: string
  chat: string
  at: number
  messageIds: () => string[]
  /** Null when only the chat itself can tell. */
  isActive: boolean | null
}

/** Matters an employee began that are being worked on. One that only waits for somebody's word is not. */
export async function listOpenMatters(runtime: OrcaRuntimeService): Promise<OpenMatter[]> {
  const store = runtime.pelagoOrg?.store?.()
  if (!store) {
    return []
  }
  const worked = await store.listDelegations({ statuses: ['assigned', 'in_progress', 'rejected'], limit: 1_000 })
  const known = new Map(worked.map((task) => [task.delegationId, task]))
  const matters = new Map<string, OpenMatter>()
  for (const task of worked) {
    let top = task
    for (let level = 0; top.parentDelegationId && level < MAX_LEVELS; level += 1) {
      const parent = known.get(top.parentDelegationId) ?? (await store.getDelegation(top.parentDelegationId))
      if (!parent) {
        break
      }
      known.set(parent.delegationId, parent)
      top = parent
    }
    if (top.issuerBotId !== null && top.issuerSessionId !== null) {
      const matter = matters.get(top.delegationId) ?? {
        top, worked: [], from: expandSessionLineageIds(top.issuerSessionId)
      }
      matter.worked.push(task)
      matters.set(top.delegationId, matter)
    }
  }
  return [...matters.values()]
}

export const listActiveAutomaticRuns = (runtime: OrcaRuntimeService): AutomationRun[] =>
  (runtime.listAutomationRuns?.() ?? []).filter(
    (run) => run.trigger !== 'manual' && !isFinalAutomationRunStatus(run.status)
  )

function beginningOfRun(run: AutomationRun, isActive: boolean): Beginning[] {
  return run.sessionKind === 'chat' && run.chatSessionId
    ? [
        {
          title: run.title,
          chat: run.chatSessionId,
          at: run.createdAt,
          messageIds: () => [
            automationRunOperationId(run, 'run-message'),
            automationRunOperationId(run, 'outcome-followup'),
            automationRunOperationId(run, 'claims-check'),
            ...getAutomationRunContinuationMessages(run.id)
          ],
          isActive
        }
      ]
    : []
}

async function beginningsOfEvents(runtime: OrcaRuntimeService, now: number): Promise<Beginning[]> {
  const dispatches: ZtcEventDispatchWithContext[] =
    (await runtime.ztcEvents
      ?.listDispatchesKeyset?.({ sinceMs: now - WAKES_LOOKED_AT_MS, limit: 500 })
      .catch(() => [])) ?? []
  return dispatches.flatMap(({ actionKind, metadata, ruleName, startedAt }) =>
    actionKind === 'wake_bot' && typeof metadata?.sessionId === 'string'
      ? [
          {
            title: ruleName,
            chat: metadata.sessionId,
            at: startedAt,
            messageIds: () => (typeof metadata.messageId === 'string' ? [metadata.messageId] : []),
            isActive: null
          }
        ]
      : []
  )
}

const isWorking = (chat: string): boolean =>
  getStructuredAgentSessionHost()?.publishedWork(chat)?.working === true

async function workOf(
  runtime: OrcaRuntimeService,
  { title, chat, at, messageIds, isActive }: Beginning,
  matters: readonly OpenMatter[]
): Promise<AutomaticWork | null> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return null
  }
  const mine = matters.filter(({ from }) => from.includes(chat))
  const none = { title, chat, endsChat: false, endsTurn: false, queued: [] }
  const openedAt = host.deps.store.getRecord(chat)?.createdAt ?? 0
  if (openedAt >= at && !isSharedEmployeeChat(runtime, chat)) {
    const until = isActive ? Infinity : await firstWordsOfAPerson(host, chat, at)
    const within = (time: number): boolean => time >= at && time < until
    return {
      ...none,
      endsChat: isActive ?? (until === Infinity && isWorking(chat)),
      within,
      tasks: mine.filter(({ top }) => within(top.createdAt)).map(({ top }) => top.delegationId)
    }
  }
  // A turn there is over within a day, so older prompts cannot have led to these tasks.
  if (!isActive && !isWorking(chat) && !mine.some(({ top }) => top.createdAt - at < DAY_MS)) {
    return null
  }
  const { turns, queued } = await readTurnsOfMessages(host, chat, messageIds())
  const within = (time: number): boolean =>
    turns.some(({ startedAt, endedAt }) => time >= startedAt && time <= (endedAt ?? Infinity))
  return {
    ...none,
    endsTurn: turns.some(({ endedAt }) => endedAt === null),
    queued,
    within,
    tasks: mine.filter(({ top }) => within(top.createdAt)).map(({ top }) => top.delegationId)
  }
}

/** What one run began, also one the owner started by hand; null when its chat is not known here. */
export async function workOfRun(
  runtime: OrcaRuntimeService,
  run: AutomationRun,
  matters: readonly OpenMatter[]
): Promise<AutomaticWork | null> {
  const [beginning] = beginningOfRun(run, true)
  return beginning ? workOf(runtime, beginning, matters) : null
}

/** Tasks an automatic workflow's step handed out that outlived its run. */
async function workOfStep(
  runtime: OrcaRuntimeService,
  { top }: OpenMatter
): Promise<AutomaticWork | null> {
  const chat = top.issuerSessionId!
  const host = getStructuredAgentSessionHost()
  const found = await runtime.pelagoPipelines?.findLatestStepBySession?.(chat)
  const run = found?.kind === 'found' ? await runtime.pelagoPipelines.getRun(found.step.runId) : null
  if (
    !host ||
    !run ||
    !AUTOMATIC_WORKFLOW_TRIGGERS.has(run.triggerKind) ||
    isSharedEmployeeChat(runtime, chat) ||
    top.createdAt >= (await firstWordsOfAPerson(host, chat, 0))
  ) {
    return null
  }
  return {
    title: run.pipelineName, chat, endsChat: false, endsTurn: false, queued: [], within: () => false, tasks: [top.delegationId]
  }
}

/** All automatic work in chats, with the tasks handed out from it. `active`: the runs that are to end. */
export async function listAutomaticWork(
  runtime: OrcaRuntimeService,
  active: readonly AutomationRun[],
  matters: readonly OpenMatter[],
  now = Date.now()
): Promise<AutomaticWork[]> {
  const activeIds = new Set(active.map(({ id }) => id))
  const isLookedAt = ({ chat, at, isActive }: Beginning): boolean =>
    isActive === true ||
    matters.some(({ top, from }) => top.createdAt >= at && from.includes(chat)) ||
    (isActive === null && now - at < DAY_MS && isWorking(chat))
  const beginnings = [
    ...(runtime.listAutomationRuns?.() ?? [])
      .filter((run) => run.trigger !== 'manual')
      .flatMap((run) => beginningOfRun(run, activeIds.has(run.id))),
    ...(await beginningsOfEvents(runtime, now))
  ].filter(isLookedAt)
  const read = async (work: Promise<AutomaticWork | null>, running?: Beginning): Promise<AutomaticWork[]> =>
    work.then(
      (found) => (found ? [found] : []),
      (error: unknown) => {
        console.warn('[automations] an automatic chat could not be read, so it is left alone:', error)
        return running
          ? [{
              title: running.title, chat: running.chat, endsChat: false, endsTurn: false, queued: [], within: () => false, tasks: [],
              isUnread: true
            }]
          : []
      }
    )
  const found = (
    await Promise.all(
      beginnings.map((entry) => read(workOf(runtime, entry, matters), entry.isActive ? entry : undefined))
    )
  ).flat()
  const placed = new Set(found.flatMap(({ tasks }) => tasks))
  const rest = matters.filter(({ top }) => !placed.has(top.delegationId))
  return [...found, ...(await Promise.all(rest.map((matter) => read(workOfStep(runtime, matter))))).flat()]
}
