// The owner writes into a chat whose work is with colleagues, and the turn ends without a word to them. The employee
// hears of it once, at once, and decides.
//
// "I am telling all departments now", a chief answered to "60 people instead of 40", and called nothing. It came out only
// because the owner happened to write again. Reports of tasks are compared with what was done; the words of a chat are not.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { BOT_QUIET_MARKER } from '../../../shared/bot-quiet-result'
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { mayConcernWork } from '../pelago-claims/claims-told-nobody'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { changeMessageId } from './pelago-change-message'
import { botNames, stillOpen } from './pelago-delegation-order'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { listed, sameChat } from './pelago-order-people'

const reminded = new BoundedMap<string, true>({ maxEntries: 1_000 })
export const reminderKey = (chat: string): string => `remind:${chat}`

function reminder(words: string, tasks: readonly PelagoDelegationRecord[], nameOf: (botId: string) => string, usesTools: boolean): string {
  const how = usesTools
    ? '`delegation_progress` (`tells_everyone: true`, and `agreement` with what holds now)'
    : `\`${BOT_ORCA_CLI} bot delegation progress ${tasks[0]!.delegationId} --note "<what changed>" --tells-everyone --agreement "<what holds now>"\``
  return [
    '[Pelago Change Reminder \u00b7 Internal]',
    'Your owner wrote this to you, and your turn ended:',
    fenceQuotedText(words),
    `You have given out work from this chat, and nobody there has heard of it: ${listed(tasks, nameOf)}.`,
    `If it touches that work, pass it on now with ${how}; one call reaches them all. If you answered that they know, that has not happened yet. If it does not touch it, or you wait for an answer of your owner, leave it.`,
    `Your owner has your answer already: then end this turn with only \`${BOT_QUIET_MARKER}\`. This is said only once.`
  ].join('\n')
}

export async function remindOfOwnerWords(
  deps: PelagoSupervisorDeps,
  now: number,
  input: { botId: string; sessionId: string; turnId?: string; outcome: string; assistantText?: string }
): Promise<void> {
  const bot = deps.listBots().find(({ id }) => id === input.botId)
  if (input.outcome !== 'success' || !bot || bot.paused || !deps.readOwnerTurn) {
    return
  }
  const chat = sameChat(input.sessionId)
  const tasks = (await deps.store().listDelegations({ botId: bot.id, activeOnly: true, limit: 50 })).filter(
    (task) =>
      task.issuerBotId === bot.id && task.issuerSessionId !== null && sameChat(task.issuerSessionId) === chat && stillOpen(task)
  )
  const turn = tasks.length > 0 ? await deps.readOwnerTurn(input.sessionId, input.turnId) : null
  if (!turn || turn.isPassedOn || reminded.has(turn.messageId)) {
    return
  }
  const nameOf = botNames(deps.listBots())
  const names = tasks.map(({ assigneeBotId }) => nameOf(assigneeBotId))
  if (!mayConcernWork({ ...turn, answer: input.assistantText ?? '', tasks, names })) {
    return
  }
  reminded.set(turn.messageId, true)
  await deps.sendToBotSession(bot, input.sessionId, reminder(turn.words, tasks, nameOf, callsPelagoTools(bot.agent, input.sessionId)), {
    messageId: changeMessageId(reminderKey(chat), turn.messageId, now, now)
  })
}
