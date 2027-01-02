// What somebody has to know before a result goes out: that something changed while they worked, and which parts below it
// were made before a change and not confirmed since.
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PartVersion } from './pelago-agreement-queries'
import { changeKey, hasReadChange, isBeingAsked, partsAsked } from './pelago-change-message'
import { changeLines } from './pelago-change-prompts'
import { botNames, ordersAbove } from './pelago-delegation-order'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { PelagoOrgRemote } from './pelago-org-ops'

/** While parts below are being asked, the end of a turn is no report: their answers open the next one. */
export async function partsBeingAsked(store: PelagoOrgRemote, delegationId: string): Promise<boolean> {
  const asked = await partsAsked(store)
  return asked.size > 0 && (await store.listTasksBelow([delegationId])).some((task) => asked.has(task.delegationId))
}

async function unreadChange(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  part: PartVersion,
  sessionId: string,
  now: number
): Promise<string | null> {
  if (part.given === part.version && (await hasReadChange(deps, part, sessionId))) {
    return null
  }
  const store = deps.store()
  const top = (await ordersAbove(store, record))[0] ?? record
  const agreement = await store.readAgreement([top.delegationId])
  if (!agreement?.change || agreement.version !== part.version) {
    return null
  }
  if (agreement.outside || agreement.change.outside) {
    // Words from outside never enter a running turn. On their way already, they open the next one.
    return part.given === part.version
      ? 'Not handed in yet: something changed on this order while you worked. It is the next message in this chat. End this turn now, and hand in after reading it.'
      : null
  }
  const bots = deps.listBots()
  const bot = bots.find(({ id }) => id === record.assigneeBotId)
  if (bot) {
    // Read here, it need not come once more as a message of its own.
    await deps.withdrawQueuedDelegationWakes?.(bot, sessionId, changeKey(record.delegationId)).catch(() => undefined)
  }
  await store.patchPartVersion(
    record.delegationId,
    { given: part.version, before: part.version, givenAt: now },
    now,
    part.version
  )
  return [
    'Not handed in yet: something changed on this order while you worked. Put right what it touches, then hand in again:',
    ...changeLines(agreement.change, agreement, botNames(bots))
  ].join('\n')
}

async function unconfirmedParts(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  part: PartVersion,
  now: number
): Promise<string | null> {
  if (part.warnedOf >= part.version) {
    return null
  }
  const store = deps.store()
  const nameOf = botNames(deps.listBots())
  const rows: string[] = []
  let isAnswerComing = false
  for (const task of await store.listTasksBelow([record.delegationId])) {
    const below = task.status === 'submitted' || task.status === 'accepted' ? await store.readPartVersion(task.delegationId) : null
    if (below && (isBeingAsked(below) || below.check === 'silent')) {
      isAnswerComing ||= isBeingAsked(below)
      const who = inlineUntrusted(nameOf(task.assigneeBotId), 60)
      rows.push(
        `${task.delegationId} (${who}: ${inlineUntrusted(task.title, 80)}), ${isBeingAsked(below) ? 'asked, no answer yet' : 'nobody confirmed it'}`
      )
    }
  }
  if (rows.length === 0) {
    return null
  }
  await store.patchPartVersion(record.delegationId, { warnedOf: part.version }, now, part.version)
  return [
    'Not handed in yet. These parts were made before the last change, and it is not known whether they still hold:',
    fenceQuotedText(rows.join('\n')),
    `${isAnswerComing ? 'The answers come to you in one message: end this turn and wait for them, or see for yourself.' : 'See for yourself.'} Then hand in again and name what stays unconfirmed. This is said only once.`
  ].join('\n')
}

/** Why a report does not count yet; null when nothing is in its way. */
export async function changeBeforeReport(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  sessionId: string | undefined,
  now: number
): Promise<string | null> {
  try {
    const part = sessionId ? await deps.store().readPartVersion(record.delegationId) : null
    return part && sessionId
      ? ((await unreadChange(deps, record, part, sessionId, now)) ?? (await unconfirmedParts(deps, record, part, now)))
      : null
  } catch (error) {
    console.warn('[pelago-org] could not look whether a report knows of the last change', error)
    return null
  }
}
