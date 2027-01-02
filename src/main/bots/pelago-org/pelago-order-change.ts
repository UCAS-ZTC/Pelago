// Something changed on an order people are already at work on. It goes into the order, and everybody at work on it
// hears it at once: also the other chats of the one who passes it on, which know nothing of this chat.
//
// Before, a change reached only the chat it was said in. The work went on elsewhere with the old numbers, or stopped
// and asked the owner what the owner had just said.
import { createHash, randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { moveChangeChecks } from './pelago-change-check'
import { changeKey, changeMessageId } from './pelago-change-message'
import { changeHeader, changeLines } from './pelago-change-prompts'
import type { Agreement } from './pelago-agreement-queries'
import { markAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { botNames, stillOpen } from './pelago-delegation-order'
import { sendQuestionMessage } from './pelago-delegation-question-delivery'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { OrderNote } from './pelago-order-note-queries'
import {
  acceptedBeside,
  isHandedIn,
  listed,
  listenersOf,
  MAX_LISTED,
  onlyLookedUp,
  sameChat,
  speaksForMatter,
  wholeOrderOf,
  type Listener
} from './pelago-order-people'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MAX_NOTE_CHARS = 8_000
const SAME_MATTER_MS = 10 * 60_000

export type OrderChangeInput = {
  callerBot: Bot
  callerSessionId?: string
  delegationId?: string
  note: string
  /** What holds now, whole, in place of the text before; only from whoever is responsible for the matter. */
  agreement?: string
  /** Not said to be a change, only taken for one: it wakes nobody who has handed in. */
  isOnlyNote?: boolean
}
export type OrderChangeTold = {
  delegationId: string
  /** Names; an employee told in their own other chat is there too. */
  told: string[]
  /** Handed in already, and asked whether the change touches it. */
  asked: string[]
  notReached: string[]
  message: string
}

const hex16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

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

export function orderChangePrompt(
  note: OrderNote,
  to: Pick<Listener, 'tasks' | 'done'>,
  nameOf: (botId: string) => string,
  agreement: Agreement | null = null
): string {
  const [task] = to.tasks
  return [
    changeHeader(task!.delegationId, nameOf(note.fromBotId), agreement?.version),
    `Task: ${inlineUntrusted(task!.title)}`,
    '',
    ...changeLines(note, agreement, nameOf),
    '',
    agreement?.text
      ? 'Everybody at work on the order has this now. Work out what it means for your part, for what is already made too, and go on from there. If it does not fit, say so to whoever gave you the task.'
      : 'Something changed on the order you are at work on. It counts over what you were told before, and everybody at work on it hears it now, so nobody needs to pass it on. Work out what it means for your part, for what is already made too, and go on from there. If it does not touch your part, go on as before. If it does not fit, say so to whoever gave you the task.',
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
  nameOf: (botId: string) => string,
  agreement: Agreement | null = null
): Promise<boolean> {
  const running = deps.isTurnRunning?.(to.sessionId) ?? false
  const [task] = to.tasks
  const messageId = agreement
    ? changeMessageId(changeKey(task!.delegationId), `v${agreement.version}`, now, now)
    : `${String(now).padStart(13, '0')}-${hex16(note.noteId)}${hex16(`${note.noteId}:${to.sessionId}`)}`
  if (agreement?.text) {
    // The text holds all there is to know, so an earlier version nobody read yet goes.
    await deps
      .withdrawQueuedDelegationWakes?.(to.bot, to.sessionId, changeKey(task!.delegationId), { keepMessageId: messageId })
      .catch(() => undefined)
  }
  const sent = await sendQuestionMessage(deps, to.bot, to.sessionId, orderChangePrompt(note, to, nameOf, agreement), {
    taskKind: task!.routing?.taskKind ?? 'delegation_general',
    messageId,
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
  const isResponsible = speaksForMatter(order.tops[0]!, callerBot, bots, departments)
  if (input.agreement && !isResponsible) {
    const { issuerBotId, assigneeBotId } = order.tops[0]!
    throw new Error(
      `${botNames(bots)(issuerBotId ?? assigneeBotId)} is responsible for this matter and writes what holds now. Nothing was sent: pass the change on with \`note\` alone, they hear it too.`
    )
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
  const topIds = order.tops.map(({ delegationId }) => delegationId)
  const isSaidAgain =
    ownerWords !== null &&
    (await store.listOrderNotes(topIds)).some(
      (one) =>
        one.kind === 'change' &&
        one.fromBotId === callerBot.id &&
        one.ownerWords === ownerWords &&
        now - one.createdAt < SAME_MATTER_MS
    )
  const written = input.agreement ? scrubDirectToolText(input.agreement, secrets).trim() || null : null
  const holdsNow = written !== null && isSaidAgain && (await store.readAgreement(topIds))?.text === written ? null : written
  // Told once more for the next task of the same order: the first call reached everybody already, so this is only for
  // whoever does the task it names.
  const again = isSaidAgain && holdsNow === null
  const note: OrderNote = {
    noteId: randomUUID(),
    kind: 'change',
    fromBotId: callerBot.id,
    text,
    ownerWords: again ? null : ownerWords,
    outside,
    createdAt: now
  }
  const callingChat = callerSessionId ? sameChat(callerSessionId) : null
  const nameOf = botNames(bots)
  const { agreement, asked, notAsked } =
    isResponsible && !again && !input.isOnlyNote
      ? await saveVersion(store, order, note, holdsNow, callingChat)
      : { agreement: null, asked: [], notAsked: [] }
  if (!agreement) {
    await store.saveOrderNote(topIds, note)
  }
  const all = listenersOf(order, bots, callingChat)
  // Whoever is asked answers for the part itself, so nobody has to judge it a second time.
  const own = agreement ? [] : all.own
  const gone = again ? [] : all.gone
  const listeners = again
    ? all.listeners.filter(
        ({ bot, tasks }) =>
          bot.id === record.assigneeBotId && tasks.some(({ delegationId }) => delegationId === record.delegationId)
      )
    : all.listeners.map((to) => (agreement ? { ...to, done: [] } : to))
  const reached = await Promise.all(
    listeners.map((to) => sendChange(deps, now, note, to, nameOf, agreement))
  )
  if (agreement) {
    for (const to of listeners.filter((_, index) => reached[index])) {
      const ids = to.tasks.filter((task) => task.assigneeBotId === to.bot.id).map(({ delegationId }) => delegationId)
      await store.notePartsGiven(ids, agreement.version, now)
    }
    await moveChangeChecks(deps, now)
  }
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
    asked: names(asked.map(({ assigneeBotId }) => assigneeBotId)),
    notReached,
    message: [
      `Saved with the order${agreement ? ` (version ${agreement.version})` : ''}: whoever joins later reads it too.`,
      again
        ? `Everybody at work on this order has the owner's words from you already; this addition went only to ${told.length > 0 ? listedNames(told) : 'the order, because nobody is at work on that task now'}.`
        : told.length > 0
          ? `Told now${ownerWords ? ", with the owner's own words" : ''}: everybody at work on this order, ${listedNames(told)}. One call reaches them all, whichever of its tasks you name.`
          : 'Nobody else is at work on it right now.',
      ...(notReached.length > 0 ? [`Not reached: ${notReached.join(', ')}.`] : []),
      ...(asked.length > 0
        ? [`Handed in before the change, and asked by Pelago whether it touches them: ${listed(asked, nameOf)}. They put right what it touches; whoever gave them their part gets all answers in one message. Let the result go out after that, not before.`]
        : []),
      ...(notAsked.length > 0
        ? [`Not asked, because they only looked something up: ${listed(notAsked, nameOf)}. Have it looked up again if the change touches it.`]
        : []),
      ...(own.length > 0
        ? [`You already have these back, made before the change: ${listed(own, nameOf)}. Judge each: if it no longer holds, have it done again.`]
        : []),
      ...(beside.length > 0
        ? [`Not part of this order, so not told: ${listed(beside, nameOf)}.`]
        : [])
    ].join(' ')
  }
}

/** Saved before anybody is told, with the parts that have to be asked: the app may be closed in between. */
async function saveVersion(
  store: PelagoOrgRemote,
  order: { tops: PelagoDelegationRecord[]; tasks: PelagoDelegationRecord[] },
  note: OrderNote,
  text: string | null,
  callingChat: string | null
): Promise<{ agreement: Agreement | null; asked: PelagoDelegationRecord[]; notAsked: PelagoDelegationRecord[] }> {
  const beside = await acceptedBeside(store, order.tops)
  const rootIds = [...order.tops, ...beside.tops].map(({ delegationId }) => delegationId)
  const tasks = [...order.tasks, ...beside.tasks]
  const isOwn = ({ assigneeSessionId }: PelagoDelegationRecord): boolean =>
    assigneeSessionId !== null && sameChat(assigneeSessionId) === callingChat
  const done = tasks.filter((task) => isHandedIn(task) && !isOwn(task))
  const changed = `${note.ownerWords ?? ''}\n${note.text}`
  const notAsked = done.filter((task) => onlyLookedUp(task, changed))
  const asked = done.filter((task) => !notAsked.includes(task))
  const idsOf = (some: readonly PelagoDelegationRecord[]): string[] => some.map(({ delegationId }) => delegationId)
  const version = await store.saveNewVersion({
    rootIds,
    change: note,
    text,
    atWorkIds: idsOf(tasks.filter((task) => !isHandedIn(task) && task.status !== 'canceled')),
    askedIds: idsOf(asked)
  })
  // The one who writes it knows it.
  await store.notePartsGiven(idsOf(tasks.filter((task) => isOwn(task) && !isHandedIn(task))), version, 0)
  return { agreement: await store.readAgreement(rootIds), asked, notAsked }
}
