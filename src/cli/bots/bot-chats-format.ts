// `orca bot chats` as text: each chat's id first (all `--chat` takes), then its title, when it was
// last active, and its last exchange, as `orca worktree ps` shows an agent's.
import { BOT_CHAT_ID_PREFIX, type BotChatRow } from '../../shared/bots/bot-chat-row'
import { botAddressArgument } from '../../shared/bot-roster'
import { ago, oneLine } from '../workspaces/worktree-ps-format'

export type BotChatsResult = { bot: string; chats: BotChatRow[] }

function formatChat(chat: BotChatRow, address: string, now: number): string {
  const active = ago(chat.lastActivityAt, now)
  const title = oneLine(chat.title)
  const name = chat.closed
    ? `earlier chat, closed (takes no mail)${title ? `  ${JSON.stringify(title)}` : ''}`
    : chat.home
      ? 'Home Chat (primary)'
      : title
        ? JSON.stringify(title)
        : '(untitled)'
  const asked = oneLine(chat.lastAsked)
  const said = oneLine(chat.lastSaid)
  return [
    [
      `${BOT_CHAT_ID_PREFIX}${chat.id}`,
      name,
      ...(active ? [`active ${active}`] : []),
      ...(chat.finishedTask ? ['(finished task)'] : []),
      ...(chat.routineRun ? [`(routine: ${chat.routineRun.taskName})`] : []),
      ...(chat.self ? ['(this chat)'] : []),
      ...(chat.home && !chat.closed ? [`<- where --to ${address} lands`] : [])
    ].join('  '),
    ...(asked ? [`  last asked: ${asked}`] : []),
    ...(said ? [`  last said:  ${said}`] : [])
  ].join('\n')
}

export function formatBotChats(
  result: BotChatsResult,
  now = Date.now(),
  options: { showAll?: boolean } = {}
): string {
  const showAll = options.showAll === true
  const hiddenFinishedCount = showAll
    ? 0
    : result.chats.filter((chat) => chat.finishedTask?.folded === true).length
  const hiddenRoutineCount = showAll
    ? 0
    : result.chats.filter(
        (chat) => chat.finishedTask?.folded !== true && chat.routineRun?.folded === true
      ).length
  const shown = showAll
    ? result.chats
    : result.chats.filter(
        (chat) => chat.finishedTask?.folded !== true && chat.routineRun?.folded !== true
      )
  const hiddenNotes = [
    hiddenFinishedCount > 0
      ? `${hiddenFinishedCount} more finished task ${hiddenFinishedCount === 1 ? 'chat' : 'chats'}; add --all to see ${hiddenFinishedCount === 1 ? 'it' : 'them'}.`
      : null,
    hiddenRoutineCount > 0
      ? `${hiddenRoutineCount} routine run ${hiddenRoutineCount === 1 ? 'chat' : 'chats'} folded; add --all to see ${hiddenRoutineCount === 1 ? 'it' : 'them'}.`
      : null
  ].filter((line): line is string => line !== null)
  if (shown.length === 0) {
    return hiddenNotes.length > 0
      ? [`${result.bot} has no active chats.`, ...hiddenNotes].join('\n')
      : `${result.bot} has no chat that takes mail.`
  }
  const address = botAddressArgument(result.bot)
  return [
    ...shown.map((chat) => formatChat(chat, address, now)),
    [
      "Titles only help match your owner's words; if more than one chat fits, ask them which.",
      `Ask one: pelago orchestration send --to ${address} --chat <id> --type question|handoff --subject "<text>"`,
      ...hiddenNotes
    ].join('\n')
  ].join('\n\n')
}
