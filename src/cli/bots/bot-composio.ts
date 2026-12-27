// `orca bot composio …`: the bot asks Orca for its next Composio setup card.
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { callBots } from './bot'
import { requireBotChatCaller } from './bot-chat-caller'

export const BOT_COMPOSIO_HANDLERS: Record<string, CommandHandler> = {
  'bot composio events': async ({ client, flags, json }) => {
    const config = getOptionalStringFlag(flags, 'config')
    const result = await callBots<{ message: string }>(client, 'bots.composio.events', {
      ...requireBotChatCaller(),
      hookId: getRequiredStringFlag(flags, 'hook'),
      trigger: getRequiredStringFlag(flags, 'trigger'),
      ...(config ? { config } : {})
    })
    printResult(result, json, (value) => value.message)
  },
  'bot composio setup': async ({ client, flags, json }) => {
    const app = getOptionalStringFlag(flags, 'app')
    const name = getOptionalStringFlag(flags, 'name')
    const result = await callBots<{ card: string | null; message: string }>(
      client,
      'bots.composio.setup',
      { ...requireBotChatCaller(), ...(app ? { app } : {}), ...(name ? { name } : {}) }
    )
    printResult(result, json, (value) => value.message)
  }
}
