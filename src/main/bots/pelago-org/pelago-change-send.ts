// Sends a change to those it concerns. What somebody says about one matter in one turn is one change: it is saved with
// every call, and goes out once, as it stands when that turn ends or waits.
//
// A chief told three departments one after the other, each time with another text. Everybody got every text, and one table
// was made over and over.
import { createHash } from 'node:crypto'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { Agreement } from './pelago-agreement-queries'
import { moveChangeChecks, noteChangeAnswer } from './pelago-change-check'
import { changeKey, changeMessageId, type GatheredChange, gatheredChanges } from './pelago-change-message'
import { changeHeader, changeLines } from './pelago-change-prompts'
import { markAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { botNames } from './pelago-delegation-order'
import { sendQuestionMessage } from './pelago-delegation-question-delivery'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { OrderNote } from './pelago-order-note-queries'
import { listed, listenersOf, sameChat, wholeOrderOf, type Listener } from './pelago-order-people'

/** So long a turn that goes on with something else keeps nobody waiting for what it has passed on. */
const GOES_ON_WITHOUT_MS = 45_000

const hex16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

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

/** The newest version, as it is saved now, to everybody at work who does not have it yet; then to those who handed in. */
export async function sendVersion(
  deps: PelagoSupervisorDeps,
  now: number,
  { matterId, chat }: Pick<GatheredChange, 'matterId' | 'chat'>
): Promise<{ reached: Listener[]; missed: Listener[]; gone: string[] }> {
  const store = deps.store()
  const bots = deps.listBots()
  const top = await store.getDelegation(matterId)
  const agreement = await store.readAgreement([matterId])
  if (!top || !agreement?.change) {
    return { reached: [], missed: [], gone: [] }
  }
  const { change, version } = agreement
  const { listeners, gone } = listenersOf(await wholeOrderOf(store, top), bots, chat)
  const reached: Listener[] = []
  const missed: Listener[] = []
  await Promise.all(
    listeners.map(async (to) => {
      const own = to.tasks.filter(
        ({ assigneeBotId, assigneeSessionId }) =>
          assigneeBotId === to.bot.id && assigneeSessionId !== null && sameChat(assigneeSessionId) === sameChat(to.sessionId)
      )
      const given = await Promise.all(own.map(async ({ delegationId }) => (await store.readPartVersion(delegationId))?.given ?? 0))
      if (own.length === to.tasks.length && given.every((one) => one >= version)) {
        // Read already, when the part was about to be handed in.
        reached.push(to)
        return
      }
      if (!(await sendChange(deps, now, change, { ...to, done: [] }, botNames(bots), agreement))) {
        missed.push(to)
        return
      }
      reached.push(to)
      await store.notePartsGiven(own.map(({ delegationId }) => delegationId), version, now)
    })
  )
  await moveChangeChecks(deps, now)
  return { reached, missed, gone }
}

/** It waits for the end of the turn that passes it on. */
export function gatherChange(deps: PelagoSupervisorDeps, now: number, change: Omit<GatheredChange, 'at'>): void {
  gatheredChanges(deps).set(`${change.chat} ${change.matterId}`, { ...change, at: now })
  deps.armWatchdog?.()
}

/** At the end of a turn of this chat; without one, whatever need not wait any longer. */
export async function sendGathered(deps: PelagoSupervisorDeps, now: number, sessionId?: string): Promise<void> {
  const gathered = gatheredChanges(deps)
  for (const [key, change] of gathered) {
    const isDue =
      sessionId === undefined
        ? now - change.at > GOES_ON_WITHOUT_MS || !deps.isTurnRunning?.(change.sessionId) || deps.isTurnWaiting?.(change.sessionId)
        : sameChat(sessionId) === change.chat
    if (isDue) {
      gathered.delete(key)
      await sendVersion(deps, now, change).catch((error: unknown) => {
        console.warn('[pelago-org] a change could not be sent on', error)
      })
    }
  }
}

/** What was passed on in the turn goes out; what was asked before it is answered by its closing words. */
export async function changesAtTurnEnd(
  deps: PelagoSupervisorDeps,
  now: number,
  input: Parameters<typeof noteChangeAnswer>[2]
): Promise<void> {
  await sendGathered(deps, now, input.sessionId)
  await noteChangeAnswer(deps, now, input).catch((error: unknown) => {
    console.warn('[pelago-org] an answer to a change was not noted', error)
  })
}
