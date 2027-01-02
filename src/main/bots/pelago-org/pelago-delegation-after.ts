// One task that builds on another. Whoever hands out both says so once; the later one begins by itself as soon as the
// earlier one is handed in, and its result and files go straight to the colleague who needs them.
//
// Before, every result went up to the manager, who was woken, read it, wrote it down again for the next one and handed
// it on. That took a turn each time, and something changed on the way each time.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  didDelegationReadExternalContent,
  markDelegationReadExternalContent,
  markNextTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { callsPelagoTools, usesToolEntrancePromptFallback } from '../ztc-shared/pelago-calls-tools'
import { partsAsked } from './pelago-change-message'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { failDelegationDispatch, routeForDispatch } from './pelago-delegation-dispatch-failure'
import { botNames } from './pelago-delegation-order'
import { putRightLines } from './pelago-delegation-put-right'
import { orderContextToGive } from './pelago-order-origin'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { stageDelegationSharedFiles } from './pelago-delegation-shared-files'
import { prepareDispatchSharedFiles } from './pelago-delegation-shared-files-cleanup'
import type { PelagoDelegationDispatchInput, PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { notifyBatchBarrierIfComplete, RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'
import { sendChange } from './pelago-order-change'
import type { OrderNote } from './pelago-order-note-queries'

const MAX_SHARED_FILES = 5
const isIn = ({ status }: PelagoDelegationRecord): boolean => status === 'submitted' || status === 'accepted'
const isLost = (task: PelagoDelegationRecord | null): boolean =>
  !task || task.status === 'failed' || task.status === 'canceled'
const label = ({ delegationId, title }: PelagoDelegationRecord): string =>
  `${delegationId} ("${inlineUntrusted(title, 80)}")`

/** The tasks a new one builds on, by id or by title. Only what the same hand gave out. */
export async function tasksBefore(
  deps: PelagoSupervisorDeps,
  { after, issuerBot }: Pick<PelagoDelegationDispatchInput, 'after' | 'issuerBot'>
): Promise<PelagoDelegationRecord[]> {
  const asked = [...new Set((after ?? []).map((one) => one.trim()).filter(Boolean))]
  if (asked.length === 0) {
    return []
  }
  const store = deps.store()
  const issuerId = issuerBot?.id ?? null
  // Newest first: a title may have been used before.
  const given = (
    await store.listDelegations({ ...(issuerBot ? { botId: issuerBot.id } : {}), limit: 200 })
  )
    .filter((one) => one.issuerBotId === issuerId)
    .toSorted((a, b) => b.createdAt - a.createdAt)
  return asked.map((name) => {
    const found =
      given.find(({ delegationId }) => delegationId === name) ?? given.find(({ title }) => title.trim() === name)
    if (!found) {
      const open = given.filter((one) => !isLost(one)).slice(0, 6).map(label).join(', ')
      throw new Error(
        `"${inlineUntrusted(name, 80)}" is none of the tasks you handed out${open ? `: ${open}` : ''}. Name one of those, or hand that one out first.`
      )
    }
    if (isLost(found)) {
      throw new Error(`${label(found)} is ${found.status}. Hand it out again first, or go on without it.`)
    }
    return found
  })
}

/** Where the new task and what it builds on come back together. */
export function batchWith(
  input: PelagoDelegationDispatchInput,
  before: readonly PelagoDelegationRecord[]
): PelagoDelegationDispatchInput {
  const open = before.filter((one) => !isIn(one))
  if (open.length === 0) {
    return input
  }
  const batchId =
    input.batchId?.trim() || open.find((one) => one.batchId)?.batchId || `after-${open[0]!.delegationId}`
  const notifyPolicy = input.notifyPolicy && input.notifyPolicy !== 'each' ? input.notifyPolicy : 'batch_all'
  return { ...input, batchId, notifyPolicy }
}

/** Keeps a task just handed out until what it builds on is there; begins at once when it is there already. */
export async function beginAfter(
  deps: PelagoSupervisorDeps,
  created: PelagoDelegationRecord,
  before: readonly PelagoDelegationRecord[],
  now: number
): Promise<PelagoDelegationRecord> {
  const store = deps.store()
  const ids = before.map(({ delegationId }) => delegationId)
  // Waiting is no standstill: the clock for stuck tasks does not run.
  await store.updateDelegation(created.delegationId, { waitingStartedAt: now, lastActivityAt: now }, now, ['assigned'])
  await store.saveTaskAfter(created.delegationId, ids, created.batchId ?? '', now)
  await moveWaitingTasks(deps, now)
  deps.notifyChanged()
  const current = (await store.getDelegation(created.delegationId)) ?? created
  if (current.status === 'failed') {
    throw new Error(current.lastError ?? 'The task could not begin.')
  }
  return current
}

/** What the earlier ones made, copied to the one who goes on with it. Paths stay in their reports when that fails. */
async function withTheirFiles(
  deps: PelagoSupervisorDeps,
  task: PelagoDelegationRecord,
  target: Bot,
  issuer: Bot | null,
  before: readonly PelagoDelegationRecord[],
  now: number
): Promise<PelagoDelegationRecord> {
  const own = task.sharedFiles ?? []
  const made = before.flatMap(({ resultJson }) => parseDelegationDeliverables(resultJson).deliverablePaths)
  const paths = [...new Set(made)].slice(0, Math.max(0, MAX_SHARED_FILES - own.length))
  if (paths.length === 0) {
    return task
  }
  try {
    const sources = await prepareDispatchSharedFiles(deps, {
      issuerBot: issuer,
      issuerSessionId: task.issuerSessionId,
      sharedFiles: paths
    })
    const staged = await stageDelegationSharedFiles({
      sources,
      delegationId: task.delegationId,
      assigneeBot: target,
      botsRoot: deps.botsRoot
    })
    return (
      (await deps
        .store()
        .updateDelegation(task.delegationId, { sharedFilesJson: JSON.stringify([...own, ...staged]) }, now, [
          'assigned'
        ])) ?? task
    )
  } catch (error) {
    console.warn('[pelago-org] could not copy the files a task builds on', error)
    return task
  }
}

async function begin(
  deps: PelagoSupervisorDeps,
  waiting: PelagoDelegationRecord,
  before: readonly PelagoDelegationRecord[],
  now: number
): Promise<void> {
  const store = deps.store()
  const bots = deps.listBots()
  const target = bots.find(({ id }) => id === waiting.assigneeBotId)
  const issuer = bots.find(({ id }) => id === waiting.issuerBotId) ?? null
  let sessionId: string | null = null
  try {
    if (!target || target.paused) {
      throw new Error(`${target?.name ?? 'The employee'} is not available.`)
    }
    const task = await withTheirFiles(deps, waiting, target, issuer, before, now)
    const route = await routeForDispatch(deps, target, {
      issuerBot: issuer,
      toBot: target.id,
      title: task.title,
      body: task.body
    })
    const agent = route?.bot.agent ?? target.agent
    const prompt = buildPelagoDirectivePrompt(task, issuer, {
      order: { context: await orderContextToGive(store, task), nameOf: botNames(bots) },
      putRight: await putRightLines(store, task, bots),
      useNativeCollabTools: callsPelagoTools(agent),
      fallbackCliReport: usesToolEntrancePromptFallback(agent)
    })
    sessionId = await deps.startSubordinateSession(target, prompt, route)
    if (before.some(({ delegationId }) => didDelegationReadExternalContent(delegationId))) {
      markDelegationReadExternalContent(task.delegationId)
      markNextTurnReadExternalContent(sessionId, { priorTurnId: null })
    }
    const active = await store.updateDelegation(
      task.delegationId,
      {
        assigneeSessionId: sessionId,
        status: 'in_progress',
        waitingStartedAt: null,
        lastActivityAt: now,
        ...(route?.meta ? { routingJson: JSON.stringify(route.meta) } : {})
      },
      now,
      ['assigned']
    )
    if (!active) {
      // Canceled while it was starting.
      await deps.cancelSessionTurn?.(sessionId, task.delegationId).catch(() => undefined)
      return
    }
    await deps.syncDelegationBriefingCard?.(active).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.assigned',
      source: issuer ? `bot:${issuer.id}` : 'owner',
      subject: active.delegationId,
      actorBotId: issuer?.id,
      payload: {
        delegationId: active.delegationId,
        batchId: active.batchId,
        assigneeBotId: target.id,
        assigneeName: target.name,
        title: active.title
      },
      result: { status: 'in_progress', delegationId: active.delegationId }
    })
  } catch (error) {
    if (sessionId) {
      await deps.cancelSessionTurn?.(sessionId, waiting.delegationId).catch(() => undefined)
    }
    await failDelegationDispatch(deps, waiting.delegationId, 'Session start failed', error, now)
  }
}

/** It will never get what it builds on: whoever handed it out hears that with the rest, and decides anew. */
async function giveUp(
  deps: PelagoSupervisorDeps,
  waiting: PelagoDelegationRecord,
  lost: PelagoDelegationRecord | null,
  now: number
): Promise<void> {
  const why = `it builds on ${lost ? label(lost) : 'a task that is gone'}, which ${lost?.status === 'failed' ? 'failed' : 'was canceled'}`
  if (lost?.status === 'failed') {
    await failDelegationDispatch(deps, waiting.delegationId, 'Not started', new Error(why), now)
    return
  }
  const canceled = await deps
    .store()
    .updateDelegation(waiting.delegationId, { status: 'canceled', feedback: `Not started: ${why}`, settledAt: now }, now, [
      'assigned'
    ])
  if (canceled) {
    await notifyBatchBarrierIfComplete(deps, canceled, now)
  }
}

const moving = new WeakSet<PelagoSupervisorDeps>()
const moveAgain = new WeakSet<PelagoSupervisorDeps>()

/** Looks at every waiting task: begins those whose turn it is, gives up those that wait for nothing. Called when a task
 *  settles and by the regular sweep, which also covers a restart in between. */
export async function moveWaitingTasks(deps: PelagoSupervisorDeps, now: number): Promise<void> {
  // Starting one can settle another; that call comes back here while this one is still at work.
  moveAgain.add(deps)
  if (moving.has(deps)) {
    return
  }
  moving.add(deps)
  try {
    while (moveAgain.delete(deps)) {
      const store = deps.store()
      const asked = await partsAsked(store)
      for (const waiting of await store.listWaitingTasks()) {
        const before = await Promise.all(
          (await store.listTasksBefore(waiting.delegationId)).map((id) => store.getDelegation(id))
        )
        const lost = before.find(isLost)
        if (lost !== undefined) {
          await giveUp(deps, waiting, lost, now)
        } else if (
          before.every((one): one is PelagoDelegationRecord => one !== null && isIn(one)) &&
          // What it builds on is being looked at again because something changed.
          !before.some(({ delegationId }) => asked.has(delegationId))
        ) {
          await begin(deps, waiting, before, now)
        }
      }
    }
  } catch (error) {
    console.warn('[pelago-org] could not look at the waiting tasks', error)
  } finally {
    moving.delete(deps)
  }
}

/** Done once more after a colleague went on with it: they hear that, and go on with the new version. */
export async function tellWhoeverGoesOn(
  deps: PelagoSupervisorDeps,
  again: PelagoDelegationRecord,
  now: number
): Promise<void> {
  const bots = deps.listBots()
  const files = parseDelegationDeliverables(again.resultJson).deliverablePaths
  const note: OrderNote = {
    noteId: `again:${again.delegationId}:${now}`,
    kind: 'change',
    fromBotId: again.assigneeBotId,
    text: [
      `"${inlineUntrusted(again.title, 80)}", which you go on with, was done once more. This version counts:`,
      again.summary ?? '',
      ...(files.length > 0 ? [`Files: ${files.join(', ')}`] : [])
    ].join('\n'),
    ownerWords: null,
    outside: didDelegationReadExternalContent(again.delegationId),
    createdAt: now
  }
  for (const task of await deps.store().listTasksAfter(again.delegationId)) {
    const bot = bots.find(({ id }) => id === task.assigneeBotId)
    if (bot && !bot.paused && task.assigneeSessionId && RECOVERABLE_DELEGATION_STATUSES.includes(task.status)) {
      await sendChange(deps, now, note, { bot, sessionId: task.assigneeSessionId, tasks: [task], done: [] }, botNames(bots))
    }
  }
}
