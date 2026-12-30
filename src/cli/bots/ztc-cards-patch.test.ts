import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { ZTC_BOT_CARDS_COMMAND_SPECS } from '../specs/ztc-bot-cards'
import { ZTC_BOT_CARD_HANDLERS } from './ztc-cards'

afterEach(() => {
  vi.restoreAllMocks()
})

async function patchParams(extra: string[]): Promise<Record<string, unknown>> {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const parsed = normalizeCommandPositionals(
    ZTC_BOT_CARDS_COMMAND_SPECS,
    parseArgs(['bot', 'card', 'patch', 'kpi', '--series', 's', '--x', 'Mon', '--y', '4', ...extra])
  )
  validateCommandAndFlags(ZTC_BOT_CARDS_COMMAND_SPECS, parsed)
  let sent: Record<string, unknown> = {}
  await ZTC_BOT_CARD_HANDLERS['bot card patch']!({
    flags: parsed.flags,
    client: {
      call: async (_method: string, params: Record<string, unknown>) => {
        sent = params
        return { result: { card: { cardId: 'kpi', version: 2 } } }
      }
    } as never,
    cwd: '/',
    json: false,
    rawArgs: []
  })
  return sent
}

describe('bot card patch --create-chart', () => {
  it('asks for a new chart only when it is given', async () => {
    expect(await patchParams(['--create-chart'])).toMatchObject({ cardId: 'kpi', y: 4, createChart: true })
    expect(await patchParams([])).not.toHaveProperty('createChart')
  })
})
