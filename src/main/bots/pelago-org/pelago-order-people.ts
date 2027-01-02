// Who an order concerns: its tasks, the chats at work on it and those who handed in already.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { firstTasksBeside, ordersAbove, stillOpen } from './pelago-delegation-order'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { collectDescendantDelegations } from './pelago-delegation-rollup'
import type { PelagoOrgRemote } from './pelago-org-ops'

export const MAX_LISTED = 12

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

export const atWork = ({ status }: PelagoDelegationRecord): boolean =>
  status !== 'submitted' && status !== 'accepted' && status !== 'canceled'

export const isHandedIn = ({ status }: Pick<PelagoDelegationRecord, 'status'>): boolean =>
  status === 'submitted' || status === 'accepted'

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

export const listed = (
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

/** Every chat that holds open work of this order or handed out its first tasks, each once. */
export function listenersOf(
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

/** First tasks of the same matter that were accepted already, and what was cut from them. A batch name may have been used
 *  for another matter before, so there only what was still under way when one of the open ones began counts. */
export async function acceptedBeside(
  store: PelagoOrgRemote,
  tops: readonly PelagoDelegationRecord[]
): Promise<{ tops: PelagoDelegationRecord[]; tasks: PelagoDelegationRecord[] }> {
  const top = tops[0]!
  const origin = (await store.listOrderNotes([top.delegationId])).find(({ kind }) => kind === 'origin')
  const sameWords = new Set(origin ? await store.listOrderRoots(origin.noteId) : [])
  const began = Math.min(...tops.map(({ createdAt }) => createdAt))
  const found = (await firstTasksBeside(store, top, origin?.noteId ?? null)).filter(
    (one) =>
      one.status === 'accepted' &&
      (sameWords.has(one.delegationId) || (one.settledAt !== null && one.settledAt > began))
  )
  const below = await Promise.all(found.map(({ delegationId }) => collectDescendantDelegations(store, delegationId)))
  return { tops: found, tasks: [...found, ...below.flat()] }
}

/** Titles such as "look up", "find out", also in Chinese. */
const LOOKS_UP =
  /^\s*(?:\u67e5(?!\u6f0f)|\u641c|\u6838\u5b9e|\u6838\u5be6|\u4e86\u89e3|\u6253\u542c|\u6253\u807d|\u8be2\u95ee|\u8a62\u554f|look up|find out|search|ask)/i
const numbersIn = (text: string): string[] => text.match(/\d+/g) ?? []

/** It only looked something up, and nothing in it has to do with what changed: no files, and none of its numbers. Anything
 *  less clear is asked. */
export function onlyLookedUp(task: PelagoDelegationRecord, changed: string): boolean {
  const { deliverablePaths, artifactIds, codeDeliveries } = parseDelegationDeliverables(task.resultJson)
  const own = numbersIn([task.title, task.body, task.acceptanceCriteria ?? '', task.summary ?? ''].join('\n'))
  return (
    LOOKS_UP.test(task.title) &&
    deliverablePaths.length + artifactIds.length + codeDeliveries.length === 0 &&
    !numbersIn(changed).some((number) => own.includes(number))
  )
}

/** Whoever gave out the first tasks, or holds the one the owner gave, and everybody above them. */
export function speaksForMatter(
  top: PelagoDelegationRecord,
  caller: Bot,
  bots: readonly Bot[],
  departments: Parameters<typeof isOrgAncestor>[3]
): boolean {
  const responsibleId = top.issuerBotId ?? top.assigneeBotId
  return caller.id === responsibleId || isOrgAncestor(bots, caller.id, responsibleId, departments)
}
