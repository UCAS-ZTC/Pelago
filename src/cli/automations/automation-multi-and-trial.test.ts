// CLI tests for repeatable multi-time flags (--time, --trigger, --schedule), --trial on
// create & edit, `automations trial-accept`, mergeSuggestion tip output, and trial/missed formatting.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { RuntimeClient } from '../runtime/client'
import { AUTOMATION_HANDLERS } from './automations'
import { formatAutomationList, formatAutomationRuns } from './automation-format'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { formatAutomationScheduleTime } from '../../shared/automations/scheduling/automation-schedules'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CLI multi-time schedules and --trial / trial-accept', () => {
  it('combines repeated --time flags with a single preset into canonical multi-cron rrule on create', async () => {
    const client = new RuntimeClient('/unused', undefined, null, 'test-host', 'pelago')
    const call = vi.spyOn(client, 'call').mockImplementation(async (method) => {
      if (method === 'bots.list') {
        return {
          id: 'r0',
          ok: true,
          result: { bots: [{ id: 'bot-1', name: 'Ops', agent: 'pelago-direct' }] },
          _meta: { runtimeId: 'host' }
        }
      }
      return {
        id: 'r1',
        ok: true,
        result: {
          automation: {
            id: 'auto-1',
            name: 'Market check',
            prompt: 'Check prices',
            agentId: 'pelago-direct',
            bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
            projectId: '',
            workspaceMode: 'existing',
            workspaceId: null,
            reuseSession: false,
            timezone: 'UTC',
            rrule: '30 9 * * * | 0 12 * * * | 45 18 * * *',
            dtstart: 1000,
            enabled: false,
            missedRunGraceMinutes: 720,
            nextRunAt: null,
            lastRunAt: null,
            createdAt: 1000,
            updatedAt: 1000,
            executionTargetType: 'local',
            executionTargetId: 'local',
            trial: { kind: 'new', status: 'running', createdAt: 1000, updatedAt: 1000 }
          },
          trialRun: { id: 'run-trial-1', status: 'pending' },
          mergeSuggestion: {
            existingAutomationId: 'auto-0',
            existingAutomationName: 'Morning check',
            combinedRrule: '30 9 * * * | 0 12 * * * | 45 18 * * *',
            message: 'Similar task "Morning check" already exists. You can merge them into one.'
          }
        },
        _meta: { runtimeId: 'host' }
      }
    })
    const lines: string[] = []
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk))
      return true
    })

    const flags = new Map<string, string | boolean>([
      ['bot', 'Ops'],
      ['name', 'Market check'],
      ['prompt', 'Check prices'],
      ['trigger', 'daily'],
      ['time', ['09:30', '12:00', '18:45'].join(REPEATED_FLAG_SEPARATOR)],
      ['trial', true]
    ])
    await AUTOMATION_HANDLERS['automations create']({ flags, client, cwd: '/unused', json: false })

    expect(call).toHaveBeenCalledWith(
      'automation.create',
      expect.objectContaining({
        rrule: '30 9 * * * | 0 12 * * * | 45 18 * * *',
        trial: true
      })
    )
    const stdout = lines.join('')
    expect(stdout).toContain('Trial run started: run-trial-1')
    expect(stdout).toContain('Morning check')
  })

  it('combines repeated --trigger cron rules on edit and supports --trial', async () => {
    const client = new RuntimeClient('/unused', undefined, null, null, 'pelago')
    const call = vi.spyOn(client, 'call').mockImplementation(async (method) => {
      if (method === 'automation.show') {
        return {
          id: 'r0',
          ok: true,
          result: {
            automation: { id: 'auto-1', workspaceMode: 'existing', enabled: true, rrule: '0 9 * * 1-5' },
            owner: null
          },
          _meta: { runtimeId: 'host' }
        }
      }
      return {
        id: 'r1',
        ok: true,
        result: {
          automation: {
            id: 'auto-1',
            name: 'Check',
            prompt: 'Check',
            agentId: 'pelago-direct',
            projectId: '',
            workspaceMode: 'existing',
            workspaceId: null,
            reuseSession: false,
            timezone: 'UTC',
            rrule: '0 9 * * 1-5',
            dtstart: 1000,
            enabled: true,
            missedRunGraceMinutes: 720,
            nextRunAt: 2000,
            lastRunAt: null,
            createdAt: 1000,
            updatedAt: 1000,
            executionTargetType: 'local',
            executionTargetId: 'local'
          },
          trialRun: { id: 'run-edit-trial-1', status: 'pending' }
        },
        _meta: { runtimeId: 'host' }
      }
    })
    vi.spyOn(process.stdout, 'write').mockReturnValue(true)

    const flags = new Map<string, string | boolean>([
      ['id', 'auto-1'],
      ['trigger', ['0 9 * * 1-5', '0 10 * * 6'].join(REPEATED_FLAG_SEPARATOR)],
      ['trial', true]
    ])
    await AUTOMATION_HANDLERS['automations edit']({ flags, client, cwd: '/unused', json: true })

    expect(call).toHaveBeenCalledWith(
      'automation.update',
      expect.objectContaining({
        id: 'auto-1',
        trial: true,
        updates: expect.objectContaining({
          rrule: '0 9 * * 1-5 | 0 10 * * 6'
        })
      })
    )
  })

  it('rejects more than 24 repeated --time values before any runtime call', async () => {
    const client = new RuntimeClient('/unused', undefined, null, null, 'pelago')
    const call = vi.spyOn(client, 'call').mockRejectedValue(new Error('Unexpected runtime call'))
    const twentyFiveTimes = Array.from({ length: 25 }, (_, i) => `${String(i % 24).padStart(2, '0')}:${i === 24 ? '30' : '00'}`)
    const flags = new Map<string, string | boolean>([
      ['id', 'auto-1'],
      ['trigger', 'daily'],
      ['time', twentyFiveTimes.join(REPEATED_FLAG_SEPARATOR)]
    ])
    await expect(
      AUTOMATION_HANDLERS['automations edit']({ flags, client, cwd: '/unused', json: true })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
    expect(call).not.toHaveBeenCalled()
  })

  it('dispatches automations trial-accept to automation.trial.accept RPC', async () => {
    const client = new RuntimeClient('/unused', undefined, null, null, 'pelago')
    const call = vi.spyOn(client, 'call').mockImplementation(async (method) => {
      if (method === 'automation.show') {
        return {
          id: 'r0',
          ok: true,
          result: { automation: { id: 'auto-1' }, owner: { selector: { kind: 'self' } } },
          _meta: { runtimeId: 'host' }
        }
      }
      return {
        id: 'r1',
        ok: true,
        result: {
          automation: {
            id: 'auto-1',
            name: 'Market check',
            prompt: 'Check',
            agentId: 'pelago-direct',
            projectId: '',
            workspaceMode: 'existing',
            workspaceId: null,
            reuseSession: false,
            timezone: 'UTC',
            rrule: '30 9 * * *',
            dtstart: 1000,
            enabled: true,
            missedRunGraceMinutes: 720,
            nextRunAt: 2000,
            lastRunAt: null,
            createdAt: 1000,
            updatedAt: 1000,
            executionTargetType: 'local',
            executionTargetId: 'local'
          }
        },
        _meta: { runtimeId: 'host' }
      }
    })
    vi.spyOn(process.stdout, 'write').mockReturnValue(true)

    await AUTOMATION_HANDLERS['automations trial-accept']({
      flags: new Map([['id', 'auto-1']]),
      client,
      cwd: '/unused',
      json: true
    })
    expect(call).toHaveBeenCalledWith(
      'automation.trial.accept',
      expect.objectContaining({
        id: 'auto-1',
        expectedOwner: { selector: { kind: 'self' } }
      })
    )
  })

  it('formats tried-not-enabled status, [trial] run marker, and earlierMissed count', () => {
    const listText = formatAutomationList({
      automations: [
        {
          id: 'auto-trial',
          name: 'Trial task',
          prompt: 'Test',
          agentId: 'pelago-direct',
          projectId: '',
          workspaceMode: 'existing',
          workspaceId: null,
          reuseSession: false,
          timezone: 'UTC',
          rrule: '30 9 * * * | 0 12 * * *',
          dtstart: 1000,
          enabled: false,
          missedRunGraceMinutes: 720,
          nextRunAt: null,
          lastRunAt: null,
          createdAt: 1000,
          updatedAt: 1000,
          executionTargetType: 'local',
          executionTargetId: 'local',
          trial: { kind: 'new', status: 'ready', createdAt: 1000, updatedAt: 2000 }
        } as unknown as Automation
      ]
    })
    expect(listText).toContain('tried, not enabled yet')
    expect(listText).toContain(
      `Daily at ${formatAutomationScheduleTime(9, 30)}, ${formatAutomationScheduleTime(12, 0)}`
    )

    const runsText = formatAutomationRuns({
      runs: [
        {
          id: 'run-1',
          automationId: 'auto-1',
          title: 'Trial check',
          status: 'completed',
          trigger: 'manual',
          scheduledFor: 1000,
          createdAt: 1000,
          updatedAt: 2000,
          trial: true,
          earlierMissedCount: 3
        } as unknown as AutomationRun
      ]
    })
    expect(runsText).toContain('[trial]')
    expect(runsText).toContain('earlierMissed: 3')
  })
})
