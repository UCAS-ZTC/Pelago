import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES
} from '../../shared/ztc-bots/pelago-org-schema'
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

  it('defaults delegation timeout to 30 minutes and enforces 5..240 bounds on --timeout and --timeout-minutes (Issue 5g-1)', async () => {
    expect(PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES).toBe(30)
    expect(PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES).toBe(5)
    expect(PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES).toBe(240)

    const spec = findCommandSpec(COMMAND_SPECS, ['bot', 'dispatch'])
    expect(spec?.allowedFlags).toContain('timeout')
    expect(spec?.allowedFlags).toContain('timeout-minutes')

    const calls: { method: string; params: Record<string, unknown> }[] = []
    const client = {
      call: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params })
        return {
          result: {
            delegation: {
              delegationId: 'D-301',
              assigneeBotId: 'worker-1',
              title: 'Deep audit',
              notifyPolicy: 'each'
            }
          }
        }
      }
    } as never

    for (const [flag, val, expected] of [
      ['timeout', '5', 5],
      ['timeout', '10', 10],
      ['timeout', '60', 60],
      ['timeout-minutes', '120', 120],
      ['timeout', '240', 240]
    ] as const) {
      await PELAGO_DELEGATION_HANDLERS['bot dispatch']({
        flags: new Map<string, string | boolean>([
          ['to', 'worker-1'],
          ['title', 'Deep audit'],
          ['body', 'Run full verification'],
          [flag, val]
        ]),
        client,
        cwd: '/',
        json: false,
        rawArgs: []
      })
      expect(calls.at(-1)?.params.timeoutMinutes).toBe(expected)
    }

    for (const invalid of ['0', '4', '241', '999', '-10', 'abc']) {
      await expect(
        PELAGO_DELEGATION_HANDLERS['bot dispatch']({
          flags: new Map<string, string | boolean>([
            ['to', 'worker-1'],
            ['title', 'Deep audit'],
            ['body', 'Run full verification'],
            ['timeout', invalid]
          ]),
          client,
          cwd: '/',
          json: false,
          rawArgs: []
        })
      ).rejects.toThrow(/--timeout/i)
    }

    await expect(
      PELAGO_DELEGATION_HANDLERS['bot dispatch']({
        flags: new Map<string, string | boolean>([
          ['to', 'worker-1'],
          ['title', 'Deep audit'],
          ['body', 'Run full verification'],
          ['timeout', '30'],
          ['timeout-minutes', '60']
        ]),
        client,
        cwd: '/',
        json: false,
        rawArgs: []
      })
    ).rejects.toThrow(/not both/i)
  })
})
