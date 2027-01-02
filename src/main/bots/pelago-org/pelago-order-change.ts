// Something changed on an order people are already at work on. It goes into the order, and everybody at work on it
// hears it at once: also the other chats of the one who passes it on, which know nothing of this chat.
//
// Before, a change reached only the chat it was said in. The work went on elsewhere with the old numbers, or stopped
// and asked the owner what the owner had just said.
import { createHash, randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { markAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { botNames, firstTasksBeside, orderNoteLines, ordersAbove, stillOpen } from './pelago-delegation-order'
import { sendQuestionMessage } from './pelago-delegation-question-delivery'
import { collectDescendantDelegations } from './pelago-delegation-rollup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { OrderNote } from './pelago-order-note-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MAX_NOTE_CHARS = 8_000
const MAX_LISTED = 12
const SAME_MATTER_MS = 10 * 60_000

export type OrderChangeInput = {
  callerBot: Bot
  callerSessionId?: string
  delegationId?: string
  note: string
}
export type OrderChangeTold = {
  delegationId: string
  /** Names; an employee told in their own other chat is there too. */
  told: string[]
  notReached: string[]
  message: string
}

/** One chat at work on the order, and the tasks it holds or gave. */
export type Listener = {
  bot: Bot
  sessionId: string
  tasks: PelagoDelegationRecord[]
  /** What this chat handed out and already has back: it was made before the change. */
  done: PelagoDelegationRecord[]
}

export const sameChat = (sessionId: string): string =>
  isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId

const hex16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

const atWork = ({ status }: PelagoDelegationRecord): boolean =>
  status !== 'submitted' && status !== 'accepted' && status !== 'canceled'

/** The first tasks of an order (several for a batch nobody stands above) and everything cut from them. */
export async function wholeOrderOf(
  store: PelagoOrgRemote,
  record: PelagoDelegationRecord
): Promise<{ tops: PelagoDelegationRecord[]; tasks: PelagoDelegationRecord[] }> {
  const top = (await ordersAbove(store, record))[0] ?? record
  const origin = (await store.listOrderNotes([top.delegationId])).find(({ kind }) => kind === 'origin')
  const beside = await firstTasksBeside(store, top, origin?.noteId ?? null)
  const tops = [top, ...beside.filter(stillOpen)]
  const below = await Promise.all(tops.map(({ delegationId }) => collectDescendantDelegations(store, delegationId)))
  return { tops, tasks: [...tops, ...below.flat()] }
}

const listed = (
  tasks: readonly PelagoDelegationRecord[],
  nameOf: (botId: string) => string
): string =>
  tasks
    .slice(0, MAX_LISTED)
    .map(
      ({ delegationId, assigneeBotId, title }) =>
        `${delegationId} (${inlineUntrusted(nameOf(assigneeBotId), 60)}: ${inlineUntrusted(title, 80)})`
    )
    .join(', ') + (tasks.length > MAX_LISTED ? `, and ${tasks.length - MAX_LISTED} more` : '')

async function taskMeant(
  store: PelagoOrgRemote,
  input: OrderChangeInput
): Promise<PelagoDelegationRecord> {
  const record = input.delegationId
    ? await store.getDelegation(input.delegationId)
    : input.callerSessionId
      ? await store.findActiveDelegationBySession(input.callerSessionId)
      : null
  if (record) {
    return record
  }
  const open = (
    await store.listDelegations({ botId: input.callerBot.id, activeOnly: true, limit: 50 })
  ).filter(({ parentDelegationId, assigneeBotId }) => !parentDelegationId || assigneeBotId === input.callerBot.id)
  const here = input.callerSessionId ? sameChat(input.callerSessionId) : null
  const handedOut = open.filter(
    ({ issuerBotId, issuerSessionId }) =>
      issuerBotId === input.callerBot.id && issuerSessionId !== null && sameChat(issuerSessionId) === here
  )
  if (!input.delegationId && handedOut[0]) {
    // Whoever handed out one order from this chat and names no task can only mean that one.
    const { tasks } = await wholeOrderOf(store, handedOut[0])
    if (handedOut.every((one) => tasks.some(({ delegationId }) => delegationId === one.delegationId))) {
      return handedOut[0]
    }
  }
  throw new Error(
    open.length > 0
      ? `Say which task it is about (delegation_id). Open now: ${open
          .slice(0, MAX_LISTED)
          .map(({ delegationId, title }) => `${delegationId} (${inlineUntrusted(title, 80)})`)
          .join(', ')}.`
      : 'You have no open task it could be about. Hand the work out as a new task.'
  )
}

/** Every chat that holds open work of this order or handed out its first tasks, each once. */
function listenersOf(
  order: { tops: PelagoDelegationRecord[]; tasks: PelagoDelegationRecord[] },
  bots: readonly Bot[],
  callingChat: string | null
): { listeners: Listener[]; gone: string[]; own: PelagoDelegationRecord[] } {
  const byChat = new Map<string, { botId: string; sessionId: string; tasks: PelagoDelegationRecord[] }>()
  const note = (botId: string | null, sessionId: string | null, task: PelagoDelegationRecord): void => {
    if (!botId || !sessionId) {
      return
    }
    const chat = sameChat(sessionId)
    const entry = byChat.get(chat) ?? { botId, sessionId, tasks: [] }
    entry.tasks.push(task)
    byChat.set(chat, entry)
  }
  for (const task of order.tasks) {
    if (atWork(task)) {
      note(task.assigneeBotId, task.assigneeSessionId, task)
    }
  }
  for (const top of order.tops) {
    note(top.issuerBotId, top.issuerSessionId, top)
  }
  const doneFor = (chat: string, tasks: readonly PelagoDelegationRecord[]): PelagoDelegationRecord[] =>
    order.tasks.filter(
      (one) =>
        (one.status === 'submitted' || one.status === 'accepted') &&
        (tasks.some(
          ({ delegationId, assigneeSessionId }) =>
            one.parentDelegationId === delegationId && assigneeSessionId !== null && sameChat(assigneeSessionId) === chat
        ) ||
          (order.tops.includes(one) && one.issuerSessionId !== null && sameChat(one.issuerSessionId) === chat))
    )
  const listeners: Listener[] = []
  const gone: string[] = []
  for (const [chat, { botId, sessionId, tasks }] of byChat) {
    const bot = bots.find(({ id }) => id === botId)
    if (chat === callingChat) {
      continue
    }
    if (bot && !bot.paused) {
      listeners.push({ bot, sessionId, tasks, done: doneFor(chat, tasks) })
    } else {
      gone.push(botId)
    }
  }
  const mine = callingChat ? byChat.get(callingChat) : undefined
  return { listeners, gone, own: mine && callingChat ? doneFor(callingChat, mine.tasks) : [] }
}

export function orderChangePrompt(
  note: OrderNote,
  to: Pick<Listener, 'tasks' | 'done'>,
  nameOf: (botId: string) => string
): string {
  const [task] = to.tasks
  return [
    `[Pelago Change \u00b7 Internal \u00b7 ${task!.delegationId} \u00b7 From: ${inlineUntrusted(nameOf(note.fromBotId))}]`,
    `Task: ${inlineUntrusted(task!.title)}`,
    '',
    ...orderNoteLines(note, nameOf, PELAGO_OWNER_ORIGIN_LABEL),
    '',
    'Something changed on the order you are at work on. It counts over what you were told before, and everybody at work on it hears it now, so nobody needs to pass it on. Work out what it means for your part, for what is already made too, and go on from there. If it does not touch your part, go on as before. If it does not fit, say so to whoever gave you the task.',
    ...(to.done.length > 0
      ? [
          `You already have these back, made before the change: ${listed(to.done, nameOf)}. Judge each: if it no longer holds, have it done again.`
        ]
      : [])
  ].join('\n')
}

/** Into the running turn: a planner handed in the old plan while a colleague's "the place closes at 16:30" waited two
 *  minutes for the end of that turn. Words from outside wait, because only the start of a turn can set its limits.
 *  False when the chat could not be reached. */
export async function sendChange(
  deps: PelagoSupervisorDeps,
  now: number,
  note: OrderNote,
  to: Listener,
  nameOf: (botId: string) => string
): Promise<boolean> {
  const running = deps.isTurnRunning?.(to.sessionId) ?? false
  const sent = await sendQuestionMessage(deps, to.bot, to.sessionId, orderChangePrompt(note, to, nameOf), {
    taskKind: to.tasks[0]!.routing?.taskKind ?? 'delegation_general',
    messageId: `${String(now).padStart(13, '0')}-${hex16(note.noteId)}${hex16(`${note.noteId}:${to.sessionId}`)}`,
    delivery: running && !note.outside ? 'now' : 'queue',
    ...(note.outside
      ? { readExternalContent: true, source: markOutsideWords(DELEGATION_UPDATE_SOURCE) }
      : {})
  }).catch((error: unknown) => {
    console.warn('[pelago-org] a change did not reach a chat', error)
    return { delivered: false }
  })
  if (sent.delivered && running && note.outside) {
    // The end of the running turn is no report yet: the change opens the next one.
    markAnswerBehindTurn(to.sessionId)
  }
  return sent.delivered
}

export async function tellEveryoneOnOrder(
  deps: PelagoSupervisorDeps,
  now: number,
  input: OrderChangeInput
): Promise<OrderChangeTold> {
  const store = deps.store()
  const { callerBot, callerSessionId } = input
  const record = await taskMeant(store, input)
  const order = await wholeOrderOf(store, record)
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const mayChange = order.tasks.some(
    ({ assigneeBotId, issuerBotId }) =>
      assigneeBotId === callerBot.id ||
      issuerBotId === callerBot.id ||
      isOrgAncestor(bots, callerBot.id, assigneeBotId, departments)
  )
  if (!mayChange) {
    throw new Error('You are not part of this order. Tell whoever is, or your manager.')
  }
  if (!order.tasks.some(stillOpen)) {
    throw new Error('This matter is finished. Hand the change out as a new task.')
  }
  const secrets = deps.collectVaultSecrets ? await deps.collectVaultSecrets().catch(() => []) : []
  const text = scrubDirectToolText(input.note, secrets).trim().slice(0, MAX_NOTE_CHARS)
  if (!text) {
    throw new Error('Say what changed.')
  }
  const said = callerSessionId ? await deps.ownerWordsOfTurn?.(callerSessionId).catch(() => null) : null
  const outside = callerSessionId ? hasTurnReadExternalContent(callerSessionId) : false
  const ownerWords = said ? scrubDirectToolText(said.words, secrets).trim() || null : null
  // Told once more for the next task of the same order: the first call reached everybody already, so this is only for
  // whoever does the task it names.
  const again =
    ownerWords !== null &&
    (await store.listOrderNotes(order.tops.map(({ delegationId }) => delegationId))).some(
      (one) =>
        one.kind === 'change' &&
        one.fromBotId === callerBot.id &&
        one.ownerWords === ownerWords &&
        now - one.createdAt < SAME_MATTER_MS
    )
  const note: OrderNote = {
    noteId: randomUUID(),
    kind: 'change',
    fromBotId: callerBot.id,
    text,
    ownerWords: again ? null : ownerWords,
    outside,
    createdAt: now
  }
  await store.saveOrderNote(order.tops.map(({ delegationId }) => delegationId), note)

  const nameOf = botNames(bots)
  const all = listenersOf(order, bots, callerSessionId ? sameChat(callerSessionId) : null)
  const { own } = all
  const gone = again ? [] : all.gone
  const listeners = again
    ? all.listeners.filter(
        ({ bot, tasks }) =>
          bot.id === record.assigneeBotId && tasks.some(({ delegationId }) => delegationId === record.delegationId)
      )
    : all.listeners
  const reached = await Promise.all(
    listeners.map((to) => sendChange(deps, now, note, to, nameOf))
  )
  deps.notifyChanged()
  const names = (ids: readonly string[]): string[] => [...new Set(ids)].map(nameOf)
  const listedNames = (who: readonly string[]): string =>
    who.map((name) => (name === callerBot.name ? `${name} (you, in your other chat)` : name)).join(', ')
  const told = names(listeners.filter((_, index) => reached[index]).map(({ bot }) => bot.id))
  const notReached = names([...listeners.filter((_, index) => !reached[index]).map(({ bot }) => bot.id), ...gone])
  const beside = (
    await store.listDelegations({ botId: callerBot.id, activeOnly: true, limit: 50 })
  ).filter(
    (one) =>
      one.issuerBotId === callerBot.id &&
      !one.parentDelegationId &&
      one.issuerSessionId !== null &&
      one.issuerSessionId === record.issuerSessionId &&
      order.tasks.every(({ delegationId }) => delegationId !== one.delegationId)
  )
  return {
    delegationId: record.delegationId,
    told,
    notReached,
    message: [
      'Saved with the order: whoever joins later reads it too.',
      again
        ? `Everybody at work on this order has the owner's words from you already; this addition went only to ${told.length > 0 ? listedNames(told) : 'the order, because nobody is at work on that task now'}.`
        : told.length > 0
          ? `Told now${ownerWords ? ", with the owner's own words" : ''}: everybody at work on this order, ${listedNames(told)}. One call reaches them all, whichever of its tasks you name.`
          : 'Nobody else is at work on it right now.',
      ...(notReached.length > 0 ? [`Not reached: ${notReached.join(', ')}.`] : []),
      ...(own.length > 0
        ? [`You already have these back, made before the change: ${listed(own, nameOf)}. Judge each: if it no longer holds, have it done again.`]
        : []),
      ...(beside.length > 0
        ? [`Not part of this order, so not told: ${listed(beside, nameOf)}.`]
        : [])
    ].join(' ')
  }
}
