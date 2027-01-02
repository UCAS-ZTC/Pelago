// Something changed on an order people are already at work on. It goes into the order, and everybody at work on it
// hears it at once: also the other chats of the one who passes it on, which know nothing of this chat.
//
// Before, a change reached only the chat it was said in. The work went on elsewhere with the old numbers, or stopped
// and asked the owner what the owner had just said.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { gatheredChanges } from './pelago-change-message'
import { gatherChange, sendChange, sendVersion } from './pelago-change-send'
import type { Agreement } from './pelago-agreement-queries'
import { botNames, stillOpen } from './pelago-delegation-order'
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
  wholeOrderOf
} from './pelago-order-people'
import type { PelagoOrgRemote } from './pelago-org-ops'
import { reminderKey } from './pelago-owner-words-reminder'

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
  const callingChat = callerSessionId ? sameChat(callerSessionId) : null
  // Said already in this turn, and not gone out yet: this completes it.
  const open = [...gatheredChanges(deps)].find(([, one]) => one.chat === callingChat && topIds.includes(one.matterId))
  const again = !open && isSaidAgain && holdsNow === null
  const note: OrderNote = {
    noteId: randomUUID(),
    kind: 'change',
    fromBotId: callerBot.id,
    text,
    ownerWords: again ? null : ownerWords,
    outside,
    createdAt: now
  }
  const nameOf = botNames(bots)
  const { agreement, asked, notAsked } =
    isResponsible && !again && !input.isOnlyNote
      ? await saveVersion(store, order, note, holdsNow, callingChat, open?.[1].version)
      : { agreement: null, asked: [], notAsked: [] }
  if (!agreement) {
    await store.saveOrderNote(topIds, note)
  }
  const all = listenersOf(order, bots, callingChat)
  // Whoever is asked answers for the part itself, so nobody has to judge it a second time.
  const own = agreement ? [] : all.own
  let reached = all.listeners
  let missed: typeof reached = []
  let waits = false
  if (agreement) {
    if (open) {
      gatheredChanges(deps).delete(open[0])
    }
    const change = { matterId: topIds[0]!, chat: callingChat ?? '', version: agreement.version, partIds: [...order.tasks, ...asked].map(({ delegationId }) => delegationId) }
    waits = callerSessionId !== undefined && (deps.isTurnRunning?.(callerSessionId) ?? false)
    if (waits) {
      gatherChange(deps, now, { ...change, sessionId: callerSessionId! })
    } else {
      ;({ reached, missed } = await sendVersion(deps, now, change))
    }
  } else {
    const listeners = again
      ? all.listeners.filter(
          ({ bot, tasks }) =>
            bot.id === record.assigneeBotId && tasks.some(({ delegationId }) => delegationId === record.delegationId)
        )
      : all.listeners
    const sent = await Promise.all(listeners.map((to) => sendChange(deps, now, note, to, nameOf)))
    reached = listeners.filter((_, index) => sent[index])
    missed = listeners.filter((_, index) => !sent[index])
  }
  if (callerSessionId && callingChat) {
    // Passed on, so nobody needs to be reminded of it.
    await deps.withdrawQueuedDelegationWakes?.(callerBot, callerSessionId, reminderKey(callingChat)).catch(() => undefined)
  }
  deps.notifyChanged()
  const names = (ids: readonly string[]): string[] => [...new Set(ids)].map(nameOf)
  const listedNames = (who: readonly string[]): string =>
    who.map((name) => (name === callerBot.name ? `${name} (you, in your other chat)` : name)).join(', ')
  const told = names(reached.map(({ bot }) => bot.id))
  const notReached = names([...missed.map(({ bot }) => bot.id), ...(again ? [] : all.gone)])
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
        : waits
          ? `It goes out as one message when this turn ends${told.length > 0 ? `, to everybody at work on this order: ${listedNames(told)}` : ''}. So this one call is enough for all of them. Another one in this turn only adds to it, and its \`agreement\` takes the place of this one.`
          : told.length > 0
          ? `Told now${ownerWords ? ", with the owner's own words" : ''}: everybody at work on this order, ${listedNames(told)}. One call reaches them all, whichever of its tasks you name.`
          : 'Nobody else is at work on it right now.',
      ...(notReached.length > 0 ? [`Not reached: ${notReached.join(', ')}.`] : []),
      ...(asked.length > 0
        ? [`Handed in before the change, and ${waits ? 'then ' : ''}asked by Pelago whether it touches them: ${listed(asked, nameOf)}. They put right what it touches, so do not send it back yourself; whoever gave them their part gets all answers in one message. Let the result go out after that, not before.`]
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
  callingChat: string | null,
  completes?: number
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
  const ownIds = idsOf(tasks.filter((task) => isOwn(task) && !isHandedIn(task)))
  const version = await store.saveNewVersion({
    rootIds,
    change: note,
    text,
    atWorkIds: idsOf(tasks.filter((task) => !isHandedIn(task) && task.status !== 'canceled')),
    askedIds: idsOf(asked),
    completes,
    ownIds
  })
  // The one who writes it knows it.
  await store.notePartsGiven(ownIds, version, 0)
  return { agreement: await store.readAgreement(rootIds), asked, notAsked }
}
