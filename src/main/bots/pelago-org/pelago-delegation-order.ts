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
import { didDelegationReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import type { Agreement } from './pelago-agreement-queries'
import type { OrderNote } from './pelago-order-note-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MAX_LEVELS = 8
/** Only against a pasted book: a cut order is a changed one. */
const MAX_ORDER_CHARS = 20_000
const MAX_BESIDE = 8

export type OrderAbove = Pick<
  PelagoDelegationRecord,
  'delegationId' | 'issuerBotId' | 'title' | 'body' | 'acceptanceCriteria' | 'sharedFiles'
>
export type OrderContext = {
  /** From the first order down to the one this task was cut from. */
  above: OrderAbove[]
  beside: { assigneeBotId: string; title: string }[]
  /** What the owner said in a chat when the first task was handed out; none when the owner gave the task itself. */
  origin: OrderNote | null
  /** What changed since, oldest first; with an agreement only what is not in it yet. */
  changes: OrderNote[]
  /** What holds now, when whoever is responsible wrote it down or passed a change on. */
  agreement?: Agreement | null
  /** What colleagues handed in and this task goes on with. */
  builtOn: Pick<PelagoDelegationRecord, 'delegationId' | 'assigneeBotId' | 'title' | 'summary' | 'resultJson'>[]
}

export const NO_ORDER_CONTEXT: OrderContext = { above: [], beside: [], origin: null, changes: [], builtOn: [] }

type OrderStore = Pick<
  PelagoOrgRemote,
  'getDelegation' | 'listDelegations' | 'listOrderNotes' | 'listOrderRoots' | 'listTasksBefore' | 'readAgreement'
>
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

/** The other first tasks of the same matter: of one batch, or handed out on the same words of the owner. */
export async function firstTasksBeside(
  store: OrderStore,
  record: PartOfOrder,
  originId: string | null
): Promise<PelagoDelegationRecord[]> {
  const batch = record.batchId
    ? await store.listDelegations({ batchId: record.batchId, limit: 50 })
    : []
  const roots = originId === null ? [] : await store.listOrderRoots(originId)
  const handed = await Promise.all(
    roots
      .filter((id) => batch.every(({ delegationId }) => delegationId !== id))
      .map((id) => store.getDelegation(id))
  )
  return [...batch, ...handed].filter(
    (one): one is PelagoDelegationRecord =>
      one !== null &&
      one.delegationId !== record.delegationId &&
      one.parentDelegationId === null &&
      one.issuerBotId === record.issuerBotId
  )
}

/** Without them the orders themselves still hold. */
async function notesOf(store: OrderStore, roots: readonly string[]): Promise<OrderNote[]> {
  try {
    return await store.listOrderNotes(roots)
  } catch (error) {
    console.warn('[pelago-org] could not read what was said on an order', error)
    return []
  }
}

async function agreementOf(store: OrderStore, roots: readonly string[]): Promise<Agreement | null> {
  try {
    return await store.readAgreement(roots)
  } catch (error) {
    console.warn('[pelago-org] could not read what holds now on an order', error)
    return null
  }
}

/** Never fails a task: without the records the employee still has the words of whoever sent them.
 *  `said`: what the owner says in the turn a task is being handed out in. */
export async function orderContextOf(
  store: OrderStore,
  record: PartOfOrder,
  said: OrderNote | null = null
): Promise<OrderContext> {
  try {
    const above = await ordersAbove(store, record)
    const top = above[0] ?? record
    const own = await notesOf(store, [top.delegationId])
    const origin = said ?? own.find(({ kind }) => kind === 'origin') ?? null
    const beside = record.parentDelegationId
      ? await store.listDelegations({ parentDelegationId: record.parentDelegationId, limit: 50 })
      : await firstTasksBeside(store, record, origin?.noteId ?? null)
    // What changed is saved with every first task there was then; one that came later finds it with those beside it.
    const roots = above[0] ? [] : beside.filter(stillOpen).map(({ delegationId }) => delegationId)
    const changes = roots.length > 0 ? await notesOf(store, [top.delegationId, ...roots]) : own
    const agreement = await agreementOf(store, [top.delegationId, ...roots])
    const writtenAt = agreement?.text ? agreement.writtenAt : 0
    const earlier = record.delegationId
      ? await Promise.all((await store.listTasksBefore(record.delegationId)).map((id) => store.getDelegation(id)))
      : []
    return {
      above,
      origin,
      builtOn: earlier.filter((one) => one !== null),
      agreement,
      changes: changes.filter(({ kind, createdAt }) => kind !== 'origin' && createdAt > writtenAt),
      beside: beside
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
    return said ? { ...NO_ORDER_CONTEXT, origin: said } : NO_ORDER_CONTEXT
  }
}

/** All words handed down, to find the files they name. */
export const orderWords = ({ above, origin }: OrderContext): string =>
  [origin?.ownerWords ?? '', ...above.flatMap(({ body, acceptanceCriteria }) => [body, acceptanceCriteria ?? ''])].join('\n')

const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}\n(cut here; ask for the rest if you need it)` : text

/** The owner's words as they were said, then what the one who passed them on thinks. */
export function orderNoteLines(
  { kind, fromBotId, text, ownerWords, outside }: OrderNote,
  nameOf: (botId: string) => string,
  ownerLabel: string
): string[] {
  const who = inlineUntrusted(nameOf(fromBotId))
  if (kind === 'answer') {
    return [`${who} asked:`, fenceQuotedText(text), `${ownerLabel} answered, word for word:`, fenceQuotedText(ownerWords ?? '')]
  }
  return [
    ...(ownerWords ? [`${ownerLabel}, word for word:`, fenceQuotedText(cut(ownerWords, MAX_ORDER_CHARS))] : []),
    ...(outside
      ? [untrustedContent(`${who} passed this on after reading text from outside`, text)]
      : [`${who}:`, fenceQuotedText(text)])
  ]
}

/** In place of every change there was before it. */
export function agreementLines(
  { version, text, fromBotId, outside }: Agreement,
  nameOf: (botId: string) => string
): string[] {
  const who = inlineUntrusted(nameOf(fromBotId))
  return [
    `What holds now (version ${version}, by ${who}). It counts over what was said before; where it is silent or unclear, the owner's own words count:`,
    outside ? untrustedContent(`${who} wrote this after reading text from outside`, text ?? '') : fenceQuotedText(text ?? '')
  ]
}

export function orderContextLines(
  context: OrderContext,
  nameOf: (botId: string) => string,
  ownerLabel: string,
  rewrite: (text: string) => string
): string[] {
  const { above, beside, origin, changes, agreement, builtOn } = context
  const lines: string[] = []
  if (above.length > 0 || origin?.ownerWords) {
    lines.push(
      '',
      'What your part is for, word for word as it was said. It counts: do also what concerns you and got lost on the way to your part. If your part does not fit it, or you see a better way, say so to whoever gave it to you before you go on:'
    )
    if (origin?.ownerWords) {
      lines.push(
        `${ownerLabel} to ${inlineUntrusted(nameOf(origin.fromBotId))}`,
        fenceQuotedText(rewrite(cut(origin.ownerWords, MAX_ORDER_CHARS)))
      )
    }
    above.forEach(({ issuerBotId, title, body, acceptanceCriteria }, level) => {
      const who = issuerBotId ? nameOf(issuerBotId) : ownerLabel
      const criteria = acceptanceCriteria ? `\n${acceptanceCriteria}` : ''
      lines.push(
        `${level === 0 && !origin?.ownerWords ? 'Order of' : 'Added by'} ${inlineUntrusted(who)} \u00b7 ${inlineUntrusted(title)}`,
        fenceQuotedText(rewrite(cut(`${body}${criteria}`, MAX_ORDER_CHARS)))
      )
    })
  }
  if (agreement?.text) {
    lines.push('', ...agreementLines(agreement, nameOf))
  }
  if (changes.length > 0) {
    lines.push(
      '',
      agreement?.text
        ? 'Passed on since then, newest last, and not in it yet:'
        : 'What changed since then, newest last. It counts over the words above:'
    )
    for (const change of changes) {
      lines.push(...orderNoteLines(change, nameOf, ownerLabel))
    }
  }
  if (builtOn.length > 0) {
    lines.push(
      '',
      'You go on with what these colleagues made. It came straight to you; nobody looked at it in between. If something in it is missing or wrong, tell them directly:'
    )
    for (const { delegationId, assigneeBotId, title, summary, resultJson } of builtOn) {
      const who = `${inlineUntrusted(nameOf(assigneeBotId), 60)} \u00b7 ${inlineUntrusted(title, 80)}`
      const files = parseDelegationDeliverables(resultJson).deliverablePaths
      const words = rewrite([cut(summary ?? '(no words)', MAX_ORDER_CHARS), ...(files.length > 0 ? [`Files: ${files.join(', ')}`] : [])].join('\n'))
      lines.push(
        ...(didDelegationReadExternalContent(delegationId)
          ? [untrustedContent(`${who}, who had read text from outside`, words)]
          : [who, fenceQuotedText(words)])
      )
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
