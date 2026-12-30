// Tests for Finding #4 (CLI): automations list --bot filter, owner display, and suppressing stale past nextRunAt on disabled automations.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import type { Bot } from '../../shared/bot-types'
import {
  automationJson,
  formatAutomationList,
  formatAutomationShow
} from './automation-format'
import { AUTOMATION_HANDLERS } from './automations'
import { formatLocalTime } from '../output/local-time'

function makeAutomation(overrides: Partial<Automation> & { id: string; name: string }): Automation {
  return {
    prompt: 'Run check',
    agentId: 'codex',
    projectId: 'proj-1',
    workspaceMode: 'new_per_run',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: Date.UTC(2025, 11, 1, 9, 0, 0),
    nextRunAt: Date.UTC(2025, 11, 4, 9, 0, 0),
    enabled: true,
    executionTargetType: 'local',
    executionTargetId: 'local',
    createdAt: Date.UTC(2025, 11, 1),
    updatedAt: Date.UTC(2025, 11, 1),
    ...overrides
  } as Automation
}

describe('Finding #4 (CLI): automations list --bot filter, owner display, and disabled nextRunAt suppression', () => {
  const disabledXOps = makeAutomation({
    id: 'auto-xops-disabled',
    name: 'Daily X Digest',
    enabled: false,
    nextRunAt: Date.UTC(2025, 11, 4, 9, 0, 0),
    bot: { botId: 'x-ops', runsIn: 'new', resultsTo: 'chat' }
  })
  const enabledFin = makeAutomation({
    id: 'auto-fin-enabled',
    name: 'Weekly Finance Sync',
    enabled: true,
    nextRunAt: Date.UTC(2026, 5, 10, 9, 0, 0),
    bot: { botId: 'fin-1', runsIn: 'new', resultsTo: 'chat' }
  })
  const workspaceAuto = makeAutomation({
    id: 'auto-ws',
    name: 'Repo Cleanup',
    enabled: true,
    nextRunAt: Date.UTC(2026, 5, 11, 9, 0, 0)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('prints Owner on every row and suppresses stale past nextRunAt on disabled automations (text & JSON)', () => {
    const text = formatAutomationList({
      automations: [
        { ...disabledXOps, botName: 'X运营专员' },
        { ...enabledFin, botName: '财务专员' },
        { ...workspaceAuto, botName: null }
      ]
    })

    expect(text).toContain('[Owner: X运营专员]')
    expect(text).toContain('[Owner: 财务专员]')
    expect(text).toContain('[Owner: Workspace]')
    // Stale past nextRunAt (2025-12-04) MUST NOT appear on disabled task!
    expect(text).not.toContain('2025-12-04')
    expect(text).toContain('next: — (disabled)')
    // Enabled task keeps its nextRunAt timestamp
    expect(text).toContain(`next: ${formatLocalTime(Date.UTC(2026, 5, 10, 9, 0, 0))}`)

    // formatAutomationShow also suppresses nextRunAt on disabled tasks
    const showDisabled = formatAutomationShow({ automation: disabledXOps })
    expect(showDisabled).not.toContain('nextRunAt:')
    expect(showDisabled).not.toContain('2025-12-04')

    // automationJson sets nextRunAt: null on disabled tasks and preserves botName
    const jsonDisabled = automationJson({ ...disabledXOps, botName: 'X运营专员' })
    expect(jsonDisabled.nextRunAt).toBeNull()
    expect(jsonDisabled.botName).toBe('X运营专员')
  })

  it('CLI `automations list --bot <name>` resolves botId and prints botName in JSON output', async () => {
    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(' '))
    })
    const bots = [{ id: 'x-ops', name: 'X运营专员', agent: 'antigravity' } as unknown as Bot]
    const calls: { method: string; params: unknown }[] = []
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string, params?: unknown) => {
        calls.push({ method, params })
        if (method === 'bots.list') {
          return { result: { bots, threadReplies: true } }
        }
        if (method === 'automation.list') {
          return {
            result: {
              automations: [{ ...disabledXOps, botName: 'X运营专员' }],
              botNames: { 'x-ops': 'X运营专员' }
            }
          }
        }
        throw new Error(`Unexpected method ${method}`)
      })
    }

    await AUTOMATION_HANDLERS['automations list']({
      flags: new Map([['bot', 'X运营专员']]),
      client: client as never,
      cwd: '/',
      json: true
    })

    expect(calls.find((c) => c.method === 'automation.list')?.params).toMatchObject({
      botId: 'x-ops'
    })
    const raw = JSON.parse(stdout.join('\n')) as {
      result?: { automations: { id: string; botName: string; nextRunAt: number | null }[] }
      automations?: { id: string; botName: string; nextRunAt: number | null }[]
    }
    const automations = raw.result?.automations ?? raw.automations ?? []
    expect(automations).toHaveLength(1)
    expect(automations[0]).toMatchObject({
      id: 'auto-xops-disabled',
      botName: 'X运营专员',
      nextRunAt: null
    })
  })

  it('gives a one-time reminder its time as the next run, in the field a repeating one uses', async () => {
    const by = Date.UTC(2026, 5, 12, 15, 30, 0)
    const placeholder = { ...EVENT_ONLY_SCHEDULE, nextRunAt: EVENT_ONLY_SCHEDULE.dtstart }
    const reminder = makeAutomation({ id: 'auto-once', name: 'Stretch', once: { by }, ...placeholder })
    expect(automationJson(reminder)).toMatchObject({ nextRunAt: by, once: { by }, rrule: null })
    expect(automationJson({ ...reminder, enabled: false }).nextRunAt).toBeNull()
    // Without a deadline only its event starts it, so no time is made up.
    expect(automationJson({ ...reminder, once: {} }).nextRunAt).toBeNull()
    expect(formatAutomationShow({ automation: reminder })).toContain(`nextRunAt: ${formatLocalTime(by)}`)

    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(' '))
    })
    await AUTOMATION_HANDLERS['automations list']({
      flags: new Map(),
      client: {
        isRemote: false,
        call: async () => ({
          result: {
            automations: [reminder, { ...reminder, id: 'auto-fired' }],
            firedWaits: ['auto-fired']
          }
        })
      } as never,
      cwd: '/',
      json: true
    })
    const raw = JSON.parse(stdout.join('\n'))
    const listed = (raw.result ?? raw).automations as { id: string; nextRunAt: number | null }[]
    expect(listed.map(({ id, nextRunAt }) => [id, nextRunAt])).toEqual([
      ['auto-once', by],
      ['auto-fired', null]
    ])
  })
})
