// An employee has several chats, and one does not know what is said in another. When a person speaks to them in one,
// they hear which of their work is under way in the others, so that what changes it can be passed on.
import { actsForOwner } from '../../../shared/bots/bot-acts-for'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { BotTurnNote, BotTurnNoteRead } from '../bot-active-work'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { stampedPerson } from '../bot-stamped-askers'
import { BOT_WORK_NOTE_TIMEOUT_MS } from '../bot-work-record'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { saidByPerson } from './pelago-owner-words-of-turn'

const MAX_LISTED = 8
const MAX_CHATS = 500

/** Their own tasks in other chats, and those they gave from other chats that are not cut from one of those. */
export function workElsewhere(
  botId: string,
  sessionId: string,
  open: readonly PelagoDelegationRecord[]
): PelagoDelegationRecord[] {
  return open
    .filter(
      (task) =>
        // Handed in is no longer at work, unless this employee is the one to judge it.
        (task.assigneeBotId === botId &&
          task.status !== 'submitted' &&
          task.assigneeSessionId !== null &&
          task.assigneeSessionId !== sessionId) ||
        (task.issuerBotId === botId &&
          task.assigneeBotId !== botId &&
          !task.parentDelegationId &&
          task.issuerSessionId !== sessionId)
    )
    .toSorted((a, b) => a.createdAt - b.createdAt)
}

export function workElsewhereText(
  bot: Pick<Bot, 'id' | 'agent'>,
  tasks: readonly PelagoDelegationRecord[],
  nameOf: (botId: string) => string
): string {
  const rows = tasks
    .slice(0, MAX_LISTED)
    .map(
      ({ delegationId, title, assigneeBotId }) =>
        `${delegationId} ${JSON.stringify(inlineUntrusted(title, 80))}${assigneeBotId === bot.id ? '' : ` (with ${inlineUntrusted(nameOf(assigneeBotId), 60)})`}`
    )
  const more = tasks.length - MAX_LISTED
  const how = callsPelagoTools(bot.agent)
    ? '`delegation_progress` (`delegation_id`, `note`, `tells_everyone: true`)'
    : `\`${BOT_ORCA_CLI} bot delegation progress <D-xxx> --note "<what changed>" --tells-everyone\``
  return `[Pelago: you have work under way in other chats of yours, which do not hear this one: ${rows.join('; ')}${more > 0 ? `; and ${more} more` : ''}. If what is said here changes any of it, pass it on with ${how}: everybody at work on it, your other chat too, gets the words at once and goes on by them. Don't do their part again here.]`
}

/** Adds the note to what a turn is told anyway: only when a person who speaks for the owner opens it, and once until
 *  the work in the other chats is another. */
export function withWorkElsewhere(runtime: OrcaRuntimeService, read: BotTurnNoteRead): BotTurnNoteRead {
  const said = new Map<string, string>()
  const noteFor = async (
    sessionId: string,
    botId: string,
    message: Parameters<BotTurnNoteRead>[2]
  ): Promise<BotTurnNote | null> => {
    if (!saidByPerson(message) || (message.asker && !actsForOwner([stampedPerson(message.asker, null)]))) {
      return null
    }
    const bots = runtime.bots.list()
    const bot = bots.find(({ id }) => id === botId)
    const open = bot?.org
      ? await runtime.pelagoOrg.listDelegations({ botId, activeOnly: true, limit: 50 })
      : []
    const tasks = workElsewhere(botId, sessionId, open)
    const key = tasks.map(({ delegationId }) => delegationId).join(' ')
    if (!bot || tasks.length === 0 || said.get(sessionId) === key) {
      return null
    }
    return {
      text: workElsewhereText(bot, tasks, (id) => bots.find((one) => one.id === id)?.name ?? id),
      given: () => {
        said.delete(sessionId)
        said.set(sessionId, key)
        if (said.size > MAX_CHATS) {
          said.delete(said.keys().next().value ?? '')
        }
      }
    }
  }
  return async (sessionId, botId, message, clientMessageId) => {
    const [other, elsewhere] = await Promise.all([
      read(sessionId, botId, message, clientMessageId),
      // A failed or slow read means no note this turn, never a held message.
      withTimeout(
        noteFor(sessionId, botId, message).catch(() => null),
        BOT_WORK_NOTE_TIMEOUT_MS,
        null
      )
    ])
    return elsewhere === null
      ? other
      : {
          get text() {
            return [elsewhere.text, other?.text].filter(Boolean).join('\n\n')
          },
          given: () => {
            elsewhere.given()
            other?.given()
          }
        }
  }
}
