import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRpcRequestParams } from '../../main/runtime/rpc/dispatch/dispatcher-request-parsing'
import { ZTC_BOTS_CARDS_METHODS } from '../../main/runtime/rpc/methods/ztc-bots-cards'
import { ZtcCardUpsertParams } from '../../shared/ztc-cards/ztc-card-schema'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { formatHelp } from '../discovery/help'
import { COMMAND_SPECS } from '../specs'
import { ZTC_BOT_CARDS_COMMAND_SPECS } from '../specs/ztc-bot-cards'
import { ZTC_BOT_CARD_HANDLERS } from './ztc-cards'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('bot card upsert validation errors & help minimal example', () => {
  it('shows full nested path, expected, and received for deep chart point error, unknown fields, RPC dispatch, and caps at 5 issues', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'card-upsert-err-'))
    try {
      const badPayload = {
        title: 'Ops KPI',
        blocks: [
          { type: 'markdown', content: 'ok' },
          {
            type: 'chart',
            chartType: 'line',
            series: [
              {
                id: 's1',
                name: 'Latency',
                points: [
                  { x: 'W1', y: 10 },
                  { x: 'W2', y: 20 },
                  { x: 'W3', y: 'not-a-number' }
                ]
              }
            ]
          }
        ]
      }
      const badCardPath = join(dir, 'bad.json')
      writeFileSync(badCardPath, JSON.stringify(badPayload), 'utf8')

      const parsed = normalizeCommandPositionals(
        ZTC_BOT_CARDS_COMMAND_SPECS,
        parseArgs(['bot', 'card', 'upsert', 'ops-kpi', '--file', badCardPath])
      )
      validateCommandAndFlags(ZTC_BOT_CARDS_COMMAND_SPECS, parsed)

      let caught: unknown
      try {
        await ZTC_BOT_CARD_HANDLERS['bot card upsert']!({
          flags: parsed.flags,
          client: { call: vi.fn() } as never,
          cwd: dir,
          json: false,
          rawArgs: []
        })
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(Error)
      const msg = (caught as Error).message
      expect(msg).toContain('blocks[1].series[0].points[2].y')
      expect(msg).toMatch(/expected/i)
      expect(msg).toMatch(/received/i)

      // RPC parser produces the same path-rich validation error for bots.cards.upsert.
      const upsertMethod = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.upsert')!
      const rpcRes = parseRpcRequestParams(
        {
          id: 'req-1',
          authToken: 'tok',
          method: 'bots.cards.upsert',
          params: {
            cardId: 'ops-kpi',
            title: 'Ops KPI',
            blocks: [
              {
                type: 'chart',
                chartType: 'line',
                series: [{ id: 's1', name: 'Latency', data: [] }]
              }
            ]
          }
        },
        upsertMethod as never,
        { runtimeId: 'rt-1' }
      )
      expect(rpcRes.error?.ok).toBe(false)
      expect(rpcRes.error?.error.message).toContain('blocks[0].series[0]')
      expect(rpcRes.error?.error.message).toContain('data')

      // Test >5 validation errors are capped at 5 issues.
      const manyBadPath = join(dir, 'many-bad.json')
      writeFileSync(
        manyBadPath,
        JSON.stringify({
          title: 'Too Many Errors',
          blocks: [
            {
              type: 'chart',
              chartType: 'line',
              series: [
                {
                  id: 's1',
                  name: 'S1',
                  points: [
                    { x: 'p0', y: 'a' },
                    { x: 'p1', y: 'b' },
                    { x: 'p2', y: 'c' },
                    { x: 'p3', y: 'd' },
                    { x: 'p4', y: 'e' },
                    { x: 'p5', y: 'f' },
                    { x: 'p6', y: 'g' }
                  ]
                }
              ]
            }
          ]
        }),
        'utf8'
      )
      const parsedMany = normalizeCommandPositionals(
        ZTC_BOT_CARDS_COMMAND_SPECS,
        parseArgs(['bot', 'card', 'upsert', 'ops-kpi', '--file', manyBadPath])
      )
      let manyCaught: unknown
      try {
        await ZTC_BOT_CARD_HANDLERS['bot card upsert']!({
          flags: parsedMany.flags,
          client: { call: vi.fn() } as never,
          cwd: dir,
          json: false,
          rawArgs: []
        })
      } catch (err) {
        manyCaught = err
      }
      expect(manyCaught).toBeInstanceOf(Error)
      const manyMsg = (manyCaught as Error).message
      expect(manyMsg).toContain('blocks[0].series[0].points[0].y')
      expect(manyMsg).toContain('blocks[0].series[0].points[4].y')
      expect(manyMsg).not.toContain('blocks[0].series[0].points[5].y')
      expect(manyMsg).toMatch(/2 more/i)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('includes a minimal complete JSON example in help that passes real ZtcCardUpsertParams and CLI handler validation', async () => {
    const helpText = formatHelp(COMMAND_SPECS, ['bot', 'card', 'upsert'])
    expect(helpText).toContain('Examples:')
    const jsonMatch = /'(\{[^\n']+\})'/.exec(helpText)
    expect(jsonMatch?.[1]).toBeTruthy()
    const parsedExample = JSON.parse(jsonMatch![1]!) as Record<string, unknown>
    const validated = ZtcCardUpsertParams.safeParse({ cardId: 'weekly-kpi', ...parsedExample })
    expect(validated.success).toBe(true)

    const dir = mkdtempSync(join(tmpdir(), 'card-upsert-ex-'))
    try {
      const examplePath = join(dir, 'example.json')
      writeFileSync(examplePath, jsonMatch![1]!, 'utf8')
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const parsed = normalizeCommandPositionals(
        ZTC_BOT_CARDS_COMMAND_SPECS,
        parseArgs(['bot', 'card', 'upsert', 'weekly-kpi', '--file', examplePath])
      )
      validateCommandAndFlags(ZTC_BOT_CARDS_COMMAND_SPECS, parsed)
      const call = vi.fn(async () => ({ result: { card: { cardId: 'weekly-kpi', ownerBotId: 'shared', version: 1 } } }))
      await ZTC_BOT_CARD_HANDLERS['bot card upsert']!({
        flags: parsed.flags,
        client: { call } as never,
        cwd: dir,
        json: false,
        rawArgs: []
      })
      expect(call).toHaveBeenCalledTimes(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
