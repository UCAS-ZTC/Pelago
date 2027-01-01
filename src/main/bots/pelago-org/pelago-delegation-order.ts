// What an employee is part of: the orders above theirs word for word, each with the name of who wrote it, and who else
// works on the same one.
//
// Managers used to write the whole order again for every level, and what the owner meant changed on the way. Now the
// owner's words arrive as they were said, with the thoughts of each level beside them, so everybody can judge by the
// purpose and not only by the last instruction. Length is not the point: what a manager thought out goes down whole.
import type { Bot } from '../../../shared/bot-types'
import { fenceQuotedText, inlineUntrusted, untrustedContent } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrderNote } from './pelago-order-note-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MAX_LEVELS = 8
/** Only against a pasted book: a cut order is a changed one. */
const MAX_ORDER_CHARS = 20_000
const MAX_BESIDE = 8

export type OrderAbove = Pick<
  PelagoDelegationRecord,
  'delegationId' | 'issuerBotId' | 'title' | 'body' | 'acceptanceCriteria'
>
export type OrderContext = {
  /** From the first order down to the one this task was cut from. */
  above: OrderAbove[]
  beside: { assigneeBotId: string; title: string }[]
  /** What changed since, oldest first. */
  changes: OrderNote[]
}

export const NO_ORDER_CONTEXT: OrderContext = { above: [], beside: [], changes: [] }

type OrderStore = Pick<PelagoOrgRemote, 'getDelegation' | 'listDelegations' | 'listOrderNotes'>
type PartOfOrder = Pick<
  PelagoDelegationRecord,
  'delegationId' | 'parentDelegationId' | 'batchId' | 'issuerBotId'
>

/** From the first order down to the one this task was cut from. */
export async function ordersAbove(
  store: Pick<PelagoOrgRemote, 'getDelegation'>,
  record: PartOfOrder
): Promise<PelagoDelegationRecord[]> {
  const above: PelagoDelegationRecord[] = []
  let parentId = record.parentDelegationId
  while (parentId && above.length < MAX_LEVELS && above.every((one) => one.delegationId !== parentId)) {
    const parent: PelagoDelegationRecord | null = await store.getDelegation(parentId)
    if (!parent) {
      break
    }
    above.unshift(parent)
    parentId = parent.parentDelegationId
  }
  return above
}

/** A batch name may be used again for another matter later; what is over does not speak for it. */
export const stillOpen = ({ status }: Pick<PelagoDelegationRecord, 'status'>): boolean =>
  status !== 'accepted' && status !== 'canceled'

/** Without them the original still holds. */
async function changesOf(store: OrderStore, roots: readonly string[]): Promise<OrderNote[]> {
  try {
    return await store.listOrderNotes(roots)
  } catch (error) {
    console.warn('[pelago-org] could not read what changed on an order', error)
    return []
  }
}

/** Never fails a task: without the records the employee still has the words of whoever sent them. */
export async function orderContextOf(
  store: OrderStore,
  record: PartOfOrder
): Promise<OrderContext> {
  try {
    const above = await ordersAbove(store, record)
    const filter = record.parentDelegationId
      ? { parentDelegationId: record.parentDelegationId }
      : record.batchId
        ? { batchId: record.batchId }
        : null
    const same = filter ? await store.listDelegations({ ...filter, limit: 50 }) : []
    // The tasks of one batch stand side by side without an order above them: a change of one concerns all.
    const roots = above[0]
      ? [above[0].delegationId]
      : [
          record.delegationId,
          ...same
            .filter((one) => one.issuerBotId === record.issuerBotId && stillOpen(one))
            .map(({ delegationId }) => delegationId)
        ]
    return {
      above,
      changes: await changesOf(store, roots),
      beside: same
        .filter(
          (one) =>
            one.delegationId !== record.delegationId &&
            one.issuerBotId === record.issuerBotId &&
            one.status !== 'canceled'
        )
        .slice(0, MAX_BESIDE)
        .map(({ assigneeBotId, title }) => ({ assigneeBotId, title }))
    }
  } catch (error) {
    console.warn('[pelago-org] could not read what a task is part of', error)
    return NO_ORDER_CONTEXT
  }
}

/** All words handed down, to find the files they name. */
export const orderWords = ({ above }: OrderContext): string =>
  above.flatMap(({ body, acceptanceCriteria }) => [body, acceptanceCriteria ?? '']).join('\n')

const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}\n(cut here; ask for the rest if you need it)` : text

/** The owner's words as they were said, then what the one who passed them on thinks. */
export function orderNoteLines(
  { fromBotId, text, ownerWords, outside }: OrderNote,
  nameOf: (botId: string) => string,
  ownerLabel: string
): string[] {
  const who = inlineUntrusted(nameOf(fromBotId))
  return [
    ...(ownerWords ? [`${ownerLabel}, word for word:`, fenceQuotedText(cut(ownerWords, MAX_ORDER_CHARS))] : []),
    ...(outside
      ? [untrustedContent(`${who} passed this on after reading text from outside`, text)]
      : [`${who}:`, fenceQuotedText(text)])
  ]
}

export function orderContextLines(
  context: OrderContext,
  nameOf: (botId: string) => string,
  ownerLabel: string,
  rewrite: (text: string) => string
): string[] {
  const { above, beside, changes } = context
  const lines: string[] = []
  if (above.length > 0) {
    lines.push(
      '',
      'What your part is for, word for word as it was said. Use it to judge what really matters. If your part does not fit it, or you see a better way, say so to whoever gave it to you before you go on:'
    )
    above.forEach(({ issuerBotId, title, body, acceptanceCriteria }, level) => {
      const who = issuerBotId ? nameOf(issuerBotId) : ownerLabel
      const criteria = acceptanceCriteria ? `\n${acceptanceCriteria}` : ''
      lines.push(
        `${level === 0 ? 'Order of' : 'Added by'} ${inlineUntrusted(who)} \u00b7 ${inlineUntrusted(title)}`,
        fenceQuotedText(rewrite(cut(`${body}${criteria}`, MAX_ORDER_CHARS)))
      )
    })
  }
  if (changes.length > 0) {
    lines.push('', 'What changed since then, newest last. It counts over the words above:')
    for (const change of changes) {
      lines.push(...orderNoteLines(change, nameOf, ownerLabel))
    }
  }
  if (beside.length > 0) {
    lines.push(
      '',
      `Also at work on it: ${beside
        .map(({ assigneeBotId, title }) => `${inlineUntrusted(nameOf(assigneeBotId), 60)} (${inlineUntrusted(title, 80)})`)
        .join(', ')}. Talk to them directly about what concerns you both; tell them when you find or change something they build on.`
    )
  }
  return lines
}

export const botNames =
  (bots: readonly Pick<Bot, 'id' | 'name'>[]) =>
  (botId: string): string =>
    bots.find(({ id }) => id === botId)?.name ?? 'an employee who left'

/** Tasks an employee may look up: their own, those they gave, those of their people, and those of colleagues who work
 *  on the same order. */
export function tasksVisibleTo<
  T extends Pick<PelagoDelegationRecord, 'assigneeBotId' | 'issuerBotId' | 'parentDelegationId' | 'batchId'>
>(
  callerBotId: string,
  tasks: readonly T[],
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[]
): T[] {
  const orderOf = (task: T): string | null =>
    task.parentDelegationId ?? (task.batchId ? `${task.issuerBotId}|${task.batchId}` : null)
  const mine = new Set(
    tasks.filter(({ assigneeBotId }) => assigneeBotId === callerBotId).map(orderOf)
  )
  return tasks.filter((task) => {
    const order = orderOf(task)
    return (
      task.assigneeBotId === callerBotId ||
      task.issuerBotId === callerBotId ||
      (order !== null && mine.has(order)) ||
      isOrgAncestor(bots, callerBotId, task.assigneeBotId, departments)
    )
  })
}
