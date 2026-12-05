// CLI commands for `orca bot shared-memory`: list, add, forget, search, and topic read/write.
import { readFileSync } from 'node:fs'
import type { ZtcSharedBotSnapshot } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

export const ZTC_BOT_SHARED_MEMORY_HANDLERS: Record<string, CommandHandler> = {
  'bot shared-memory list': async ({ client, json }) => {
    const result = await callBots<ZtcSharedBotSnapshot>(client, 'bots.shared.get', {})
    printResult(result, json, (value) => {
      const topics =
        value.topics.length > 0
          ? `\n\nShared topics (${value.folder}/memory):\n- ${value.topics.join('\n- ')}`
          : ''
      return `${value.memory.trim()}${topics}`
    })
  },
  'bot shared-memory add': async ({ flags, client, json }) => {
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const text = textFile
      ? readFileSync(textFile, 'utf8').trim()
      : getOptionalStringFlag(flags, 'text')?.trim()
    if (!text) {
      throw new RuntimeClientError('invalid_argument', 'Missing --text or --text-file')
    }
    const selector = getOptionalStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const result = await callBots<{ alreadyInMemory: boolean; line: string }>(
      client,
      'bots.shared.memory.add',
      {
        ...callerChat(),
        ...(botId ? { botId } : {}),
        text
      }
    )
    printResult(result, json, (value) =>
      value.alreadyInMemory ? 'Already in shared memory.' : `Saved to shared memory: ${value.line}`
    )
  },
  'bot shared-memory forget': async ({ flags, client, json }) => {
    const fact = getOptionalStringFlag(flags, 'fact')?.trim()
    if (!fact) {
      throw new RuntimeClientError('invalid_argument', 'Missing --fact')
    }
    const selector = getOptionalStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const result = await callBots<{ forgot: boolean }>(client, 'bots.shared.memory.forget', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      fact
    })
    if (!result.result.forgot) {
      throw new RuntimeClientError(
        'invalid_argument',
        'No line in shared MEMORY.md states that fact.'
      )
    }
    printResult(result, json, () => 'Forgot from shared memory.')
  },
  'bot shared-memory search': async ({ flags, client, json }) => {
    const query = getOptionalStringFlag(flags, 'query')?.trim()
    if (!query) {
      throw new RuntimeClientError('invalid_argument', 'Missing --query')
    }
    const result = await callBots<{ matches: { file: string; line: string }[] }>(
      client,
      'bots.shared.memory.search',
      { query }
    )
    printResult(result, json, (value) =>
      value.matches.length === 0
        ? 'No shared memory matches found.'
        : value.matches.map((item) => `[${item.file}] ${item.line}`).join('\n')
    )
  },
  'bot shared-memory topic-read': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing <name>')
    }
    const result = await callBots<{ name: string; content: string | null }>(
      client,
      'bots.shared.topic.read',
      { name }
    )
    printResult(result, json, (value) => value.content ?? '(topic not found)')
  },
  'bot shared-memory topic-write': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')?.trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing <name>')
    }
    const textFile = getOptionalStringFlag(flags, 'text-file')
    const content = textFile ? readFileSync(textFile, 'utf8') : getOptionalStringFlag(flags, 'text')
    if (content === undefined) {
      throw new RuntimeClientError('invalid_argument', 'Missing --text or --text-file')
    }
    const result = await callBots<{ saved: string }>(client, 'bots.shared.topic.write', {
      name,
      content
    })
    printResult(result, json, (value) => `Saved shared topic memory/${value.saved}`)
  }
}
