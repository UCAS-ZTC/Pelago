// CLI tests for Pelago v0.1.39 Shared Brain, Department Memory item-level CLI, and expanded Shared Defaults.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_DEPARTMENT_HANDLERS } from './pelago-departments'
import { PELAGO_GOVERNANCE_HANDLERS } from './pelago-governance'
import { ZTC_BOT_SHARED_MEMORY_HANDLERS } from './ztc-shared-memory'

describe('Pelago v0.1.39 Shared Brain & Department Memory CLI toolchain', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('supports shared-memory topic-delete, history, and undo commands', async () => {
    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => out.push(args.join(' ')))
    const calls: { method: string; params: unknown }[] = []
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string, params: unknown) => {
        calls.push({ method, params })
        if (method === 'bots.shared.topic.delete') {
          return { result: { deleted: true } }
        }
        if (method === 'bots.shared.memory.history') {
          return { result: { rows: [{ id: 'hist-1', at: 1_700_000_000_000, summary: 'Added fact' }] } }
        }
        if (method === 'bots.shared.memory.undo') {
          return { result: { undone: true } }
        }
        throw new Error(`Unexpected ${method}`)
      })
    }

    await ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory topic-delete']!({
      flags: new Map([['name', 'stale.md']]),
      client: client as never,
      cwd: '/',
      json: false
    })
    await ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory history']!({
      flags: new Map(),
      client: client as never,
      cwd: '/',
      json: false
    })
    await ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory undo']!({
      flags: new Map([['id', 'hist-1']]),
      client: client as never,
      cwd: '/',
      json: false
    })

    expect(calls.map((c) => c.method)).toEqual([
      'bots.shared.topic.delete',
      'bots.shared.memory.history',
      'bots.shared.memory.undo'
    ])
    expect(out.join('\n')).toContain('Deleted shared topic memory/stale.md')
    expect(out.join('\n')).toContain('hist-1')
    expect(out.join('\n')).toContain('Undid shared memory history entry hist-1.')
  })

  it('supports department memory-add, memory-search, memory-forget and expanded shared-defaults set flags', async () => {
    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => out.push(args.join(' ')))
    let deptMemory = '# Engineering Memory\n\n- Always verify SQLite user_version migrations.\n'
    let savedDefaultsPatch: Record<string, unknown> | null = null
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string, params: Record<string, unknown>) => {
        if (method === 'bots.org.state') {
          return {
            result: {
              departments: [{ deptId: 'eng', name: 'Engineering', headBotId: null }],
              departmentTree: { roots: [], unassignedBotIds: [] }
            }
          }
        }
        if (method === 'bots.org.departments.memory.get') {
          return { result: { deptId: 'eng', text: deptMemory, signature: 'sig-1' } }
        }
        if (method === 'bots.org.departments.memory.save') {
          deptMemory = String(params.text ?? '')
          return { result: { ok: true, deptId: 'eng', text: deptMemory } }
        }
        if (method === 'bots.org.departments.memory.forget') {
          // Which fact that is, and whether it is only one, is the host's to say.
          expect(params).toMatchObject({ deptId: 'eng', fact: 'GPU server' })
          return { result: { forgot: true, fact: '2026-12-30 Keep release gate green on GPU server.' } }
        }
        if (method === 'bots.shared.saveDefaults') {
          savedDefaultsPatch = (params.defaults as Record<string, unknown>) ?? null
          return { result: { defaults: savedDefaultsPatch } }
        }
        throw new Error(`Unexpected ${method}`)
      })
    }

    await PELAGO_DEPARTMENT_HANDLERS['bot dept memory-add']!({
      flags: new Map([
        ['dept', 'Engineering'],
        ['text', 'Keep release gate green on GPU server.']
      ]),
      client: client as never,
      cwd: '/',
      json: false
    })
    expect(deptMemory).toContain('Keep release gate green on GPU server.')

    out.length = 0
    await PELAGO_DEPARTMENT_HANDLERS['bot dept memory-search']!({
      flags: new Map([
        ['dept', 'Engineering'],
        ['query', 'GPU server']
      ]),
      client: client as never,
      cwd: '/',
      json: false
    })
    expect(out.join('\n')).toContain('Keep release gate green on GPU server.')

    await PELAGO_DEPARTMENT_HANDLERS['bot dept memory-forget']!({
      flags: new Map([
        ['dept', 'Engineering'],
        ['fact', 'GPU server']
      ]),
      client: client as never,
      cwd: '/',
      json: false
    })
    expect(out.join('\n')).toContain('Forgot from department "Engineering" MEMORY.md: 2026-12-30 Keep release gate green')

    await PELAGO_GOVERNANCE_HANDLERS['bot shared-defaults set']!({
      flags: new Map([
        ['delegation-timeout', '45'],
        ['web-access', 'false'],
        ['daily-digest', 'true'],
        ['daily-digest-time', '08:30'],
        ['weekly-digest', 'true'],
        ['weekly-digest-day', '5'],
        ['digest-mode', 'zero_token']
      ]),
      client: client as never,
      cwd: '/',
      json: false
    })
    expect(savedDefaultsPatch).toEqual({
      defaultWebAccessEnabled: false,
      defaultDelegationTimeoutMinutes: 45,
      operatingDigestMode: 'zero_token',
      operatingDigestSchedule: {
        dailyEnabled: true,
        dailyTime: '08:30',
        weeklyEnabled: true,
        weeklyDay: 5
      }
    })
  })
})
