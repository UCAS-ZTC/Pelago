import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findCommandSpec } from '../arguments/args'
import { COMMAND_SPECS } from '../specs'
import { PELAGO_DELEGATION_HANDLERS } from './pelago-delegation'

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pelago-delegation CLI --expected-count', () => {
  it('allows --expected-count in bot dispatch spec and forwards expectedCount to bots.delegation.dispatch', async () => {
    const spec = findCommandSpec(COMMAND_SPECS, ['bot', 'dispatch'])
    expect(spec?.allowedFlags).toContain('expected-count')

    const calls: { method: string; params: Record<string, unknown> }[] = []
    await PELAGO_DELEGATION_HANDLERS['bot dispatch']({
      flags: new Map<string, string | boolean>([
        ['to', 'worker-1'],
        ['title', 'Audit chunk 1'],
        ['body', 'Review module A'],
        ['batch', 'batch-42'],
        ['notify', 'batch_all'],
        ['expected-count', '3']
      ]),
      client: {
        call: async (method: string, params: Record<string, unknown>) => {
          calls.push({ method, params })
          return {
            result: {
              delegation: {
                delegationId: 'D-101',
                assigneeBotId: 'worker-1',
                title: 'Audit chunk 1',
                notifyPolicy: 'batch_all'
              }
            }
          }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('bots.delegation.dispatch')
    expect(calls[0]?.params).toMatchObject({
      toBot: 'worker-1',
      batchId: 'batch-42',
      notifyPolicy: 'batch_all',
      expectedCount: 3
    })
  })

  it('rejects non-positive, fractional, non-numeric, or out-of-range --expected-count values', async () => {
    const client = { call: vi.fn() } as never
    for (const invalid of ['0', '-2', '1.5', '3abc', '201', 'abc']) {
      await expect(
        PELAGO_DELEGATION_HANDLERS['bot dispatch']({
          flags: new Map<string, string | boolean>([
            ['to', 'worker-1'],
            ['title', 'Audit'],
            ['body', 'Review'],
            ['expected-count', invalid]
          ]),
          client,
          cwd: '/',
          json: false,
          rawArgs: []
        })
      ).rejects.toThrow(/--expected-count/i)
    }
  })

  it('admits --deliverables and --deliverable in bot report spec and forwards deliverablePaths (F-01)', async () => {
    const spec = findCommandSpec(COMMAND_SPECS, ['bot', 'report'])
    expect(spec?.allowedFlags).toContain('deliverables')
    expect(spec?.allowedFlags).toContain('deliverable')

    const calls: { method: string; params: Record<string, unknown> }[] = []
    await PELAGO_DELEGATION_HANDLERS['bot report']({
      flags: new Map<string, string | boolean>([
        ['delegation', 'D-202'],
        ['summary', 'Finished Q4 analysis'],
        ['deliverables', '/shared/q4.md,/shared/q4.csv'],
        ['deliverable', '/shared/extra.md']
      ]),
      client: {
        call: async (method: string, params: Record<string, unknown>) => {
          calls.push({ method, params })
          return {
            result: {
              delegation: {
                delegationId: 'D-202',
                status: 'submitted'
              }
            }
          }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('bots.delegation.report')
    expect(calls[0]?.params).toMatchObject({
      delegationId: 'D-202',
      summary: 'Finished Q4 analysis',
      deliverablePaths: ['/shared/q4.md', '/shared/q4.csv', '/shared/extra.md']
    })
  })
})
