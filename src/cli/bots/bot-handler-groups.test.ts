import { describe, expect, it, vi } from 'vitest'
import { dispatch, HANDLER_COMMAND_KEYS } from '../dispatch/dispatch'
import { COMMAND_SPECS } from '../specs'
import { BOT_COMMAND_SPECS } from '../specs/bot'
import { BOT_COMPOSIO_COMMAND_SPECS } from '../specs/bot-composio'
import { BOT_GOOGLE_SETUP_COMMAND_SPECS } from '../specs/bot-google-setup'
import { BOT_ITEM_COMMAND_SPECS } from '../specs/bot-items'
import { PELAGO_ARTIFACT_COMMAND_SPECS } from '../specs/pelago-artifacts'
import { PELAGO_MODEL_COMMAND_SPECS } from '../specs/pelago-model'
import { PELAGO_ORG_COMMAND_SPECS } from '../specs/pelago-org'
import { PELAGO_PIPELINE_COMMAND_SPECS } from '../specs/pelago-pipelines'
import { ZTC_BOT_CARDS_COMMAND_SPECS } from '../specs/ztc-bot-cards'
import { ZTC_BOT_SHARED_COMMAND_SPECS } from '../specs/ztc-bot-shared'
import { ZTC_EVENT_COMMAND_SPECS } from '../specs/ztc-events'
import { BOT_HANDLER_GROUPS } from './bot-handler-groups'

const ALL_BOT_AND_EVENT_SPECS = [
  ...BOT_COMMAND_SPECS,
  ...BOT_COMPOSIO_COMMAND_SPECS,
  ...BOT_GOOGLE_SETUP_COMMAND_SPECS,
  ...BOT_ITEM_COMMAND_SPECS,
  ...ZTC_BOT_CARDS_COMMAND_SPECS,
  ...ZTC_BOT_SHARED_COMMAND_SPECS,
  ...ZTC_EVENT_COMMAND_SPECS,
  ...PELAGO_ORG_COMMAND_SPECS,
  ...PELAGO_MODEL_COMMAND_SPECS,
  ...PELAGO_ARTIFACT_COMMAND_SPECS,
  ...PELAGO_PIPELINE_COMMAND_SPECS
]

describe('BOT_HANDLER_GROUPS manifest parity', () => {
  it('registers every bot and event command spec key in BOT_HANDLER_GROUPS and HANDLER_COMMAND_KEYS', () => {
    const groupKeys = new Set(BOT_HANDLER_GROUPS.flatMap((group) => group.keys))

    const specKeys = new Set([
      ...ALL_BOT_AND_EVENT_SPECS.map((spec) => spec.path.join(' ')),
      ...COMMAND_SPECS.filter((spec) => spec.path[0] === 'bot' || spec.path[0] === 'event').map(
        (spec) => spec.path.join(' ')
      )
    ])

    const missingFromBotGroups = [...specKeys].filter((key) => !groupKeys.has(key))
    const missingFromDispatch = [...specKeys].filter((key) => !HANDLER_COMMAND_KEYS.has(key))

    expect(missingFromBotGroups).toEqual([])
    expect(missingFromDispatch).toEqual([])
    expect(groupKeys.has('bot tools host-mcp')).toBe(true)
  })

  it('exports a callable handler for every registered key in BOT_HANDLER_GROUPS', async () => {
    for (const group of BOT_HANDLER_GROUPS) {
      const loaded = await group.load()
      for (const key of group.keys) {
        expect(typeof loaded[key], `${group.name} -> "${key}"`).toBe('function')
      }
    }
  })

  it('dispatches `bot tools host-mcp` instead of failing with Unknown command', async () => {
    const call = vi.fn().mockResolvedValue({ result: { hostMcpServers: true } })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await dispatch(['bot', 'tools', 'host-mcp'], {
        flags: new Map<string, string | boolean>([['on', true]]),
        client: { call } as never,
        cwd: '/',
        json: false
      })
      expect(call).toHaveBeenCalledWith('bots.tools.setHostMcpServers', { enabled: true })
      expect(logSpy).toHaveBeenCalledWith('Host MCP sharing enabled.')
    } finally {
      logSpy.mockRestore()
    }
  })
})
