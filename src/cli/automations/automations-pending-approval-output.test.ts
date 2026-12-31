// Regression tests for D050:
// When automation.create or automation.update returns pendingApproval alongside a saved
// automation, --json must normalize event-only placeholder schedules and text output must
// preserve saved automation details, webhook/trial/merge/pin notes, and the approval summary.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import { webhookRuleId } from '../../shared/connector-webhook-contract'
import type { Automation } from '../../shared/automations/automation-definition'
import type { CommandHandler } from '../dispatch/dispatch'
import { AUTOMATION_HANDLERS } from './automations'

const NOW = Date.parse('2026-12-01T10:00:00Z')

function makeAutomation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'auto-d050',
    name: 'Webhook Watcher',
    prompt: 'Handle hook',
    precheck: null,
    agentId: 'codex',
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: EVENT_ONLY_SCHEDULE.rrule,
    dtstart: EVENT_ONLY_SCHEDULE.dtstart,
    enabled: false,
    nextRunAt: EVENT_ONLY_SCHEDULE.dtstart,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 60,
    bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
    on: [{ id: webhookRuleId('wh_0123456789abcdef'), source: 'webhook', event: 'call', rev: 1 }],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

function captureStdout(): { lines: () => string; restore: () => void } {
  const chunks: string[] = []
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    chunks.push(`${args.map(String).join(' ')}\n`)
  })
  const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk))
    return true
  })
  return {
    lines: () => chunks.join(''),
    restore: () => {
      logSpy.mockRestore()
      writeSpy.mockRestore()
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CLI pendingApproval output preserves saved automation formatting and notes (D050)', () => {
  it('normalizes event-only placeholder schedule in --json and prints saved automation + notes in text for bot create', async () => {
    const savedAuto = makeAutomation()
    const rpcResponse = {
      ok: true as const,
      result: {
        automation: savedAuto,
        trialRun: { id: 'run-trial-1' },
        mergeSuggestion: { message: 'Consider merging with existing task.' },
        pendingApproval: true,
        proposal: { proposalId: 'prop-1', summary: 'Allow overlapping runs' }
      }
    }
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string) => {
        if (method === 'bots.list') {
          return {
            ok: true,
            result: {
              bots: [
                {
                  id: 'bot-1',
                  name: 'Ops',
                  agent: 'codex',
                  folderWorkspaceId: 'fw-1',
                  threadReplies: true
                }
              ],
              webhooks: true,
              threadReplies: true
            }
          }
        }
        if (method === 'automation.create') {
          return rpcResponse
        }
        throw new Error(`Unexpected RPC ${method}`)
      })
    } as unknown as Parameters<CommandHandler>[0]['client']

    const flags = new Map<string, string | boolean>([
      ['name', 'Webhook Watcher'],
      ['prompt', 'Handle hook'],
      ['bot', 'Ops'],
      ['on', 'webhook.call'],
      ['no-prevent-overlap', true],
      ['trial', true]
    ])

    const jsonCap = captureStdout()
    try {
      await AUTOMATION_HANDLERS['automations create']({
        flags,
        client,
        cwd: process.cwd(),
        json: true
      })
      const parsed = JSON.parse(jsonCap.lines()) as {
        result: {
          automation: { rrule: string | null; dtstart: number | null }
          pendingApproval: boolean
        }
      }
      expect(parsed.result.pendingApproval).toBe(true)
      expect(parsed.result.automation.rrule).toBeNull()
      expect(parsed.result.automation.dtstart).toBeNull()
    } finally {
      jsonCap.restore()
    }

    const textCap = captureStdout()
    try {
      await AUTOMATION_HANDLERS['automations create']({
        flags,
        client,
        cwd: process.cwd(),
        json: false
      })
      const out = textCap.lines()
      expect(out).toContain('id: auto-d050')
      expect(out).toContain('The webhook wh_0123456789abcdef was made.')
      expect(out).toContain('Trial run started: run-trial-1')
      expect(out).toContain('Tip: Consider merging with existing task.')
      expect(out).toContain('Owner approval required for limit change (prop-1): Allow overlapping runs')
    } finally {
      textCap.restore()
    }
  })

  it('preserves saved automation, trial, and pinned-agent notes on edit with pendingApproval while keeping limit-only edit concise', async () => {
    const existing = makeAutomation({
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: NOW,
      nextRunAt: NOW,
      enabled: true,
      on: []
    })
    const edited = makeAutomation({
      ...existing,
      bot: {
        botId: 'bot-1',
        runsIn: 'new',
        resultsTo: 'chat',
        agentSetup: { agent: 'codex', launch: { model: 'gpt-6.1-terra' } }
      }
    })
    let updateResult: Record<string, unknown> = {
      automation: edited,
      trialRun: { id: 'run-trial-2' },
      pendingApproval: true,
      proposal: { proposalId: 'prop-2', summary: 'Raise maxRunCostUsd to $5' }
    }
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string) => {
        if (method === 'automation.show') {
          return { ok: true, result: { automation: existing } }
        }
        if (method === 'bots.list') {
          return {
            ok: true,
            result: {
              bots: [{ id: 'bot-1', name: 'Ops', agent: 'codex', folderWorkspaceId: 'fw-1' }]
            }
          }
        }
        if (method === 'automation.update') {
          return { ok: true, result: updateResult }
        }
        throw new Error(`Unexpected RPC ${method}`)
      })
    } as unknown as Parameters<CommandHandler>[0]['client']

    const cap = captureStdout()
    try {
      await AUTOMATION_HANDLERS['automations edit']({
        flags: new Map<string, string | boolean>([
          ['id', 'auto-d050'],
          ['model', 'gpt-6.1-terra'],
          ['max-run-cost', '5'],
          ['trial', true]
        ]),
        client,
        cwd: process.cwd(),
        json: false
      })
      const out = cap.lines()
      expect(out).toContain('id: auto-d050')
      expect(out).toContain('Trial run started: run-trial-2')
      expect(out).toContain("Pinned to Ops's current agent (codex)")
      expect(out).toContain('Owner approval required for limit change (prop-2): Raise maxRunCostUsd to $5')
    } finally {
      cap.restore()
    }

    // Limit-only edit (no automation in result) stays concise.
    updateResult = {
      pendingApproval: true,
      proposal: { proposalId: 'prop-3', summary: 'Raise maxRunCostUsd to $10' }
    }
    const cap2 = captureStdout()
    try {
      await AUTOMATION_HANDLERS['automations edit']({
        flags: new Map<string, string | boolean>([
          ['id', 'auto-d050'],
          ['max-run-cost', '10']
        ]),
        client,
        cwd: process.cwd(),
        json: false
      })
      expect(cap2.lines().trim()).toBe('Owner approval required (prop-3): Raise maxRunCostUsd to $10')
    } finally {
      cap2.restore()
    }
  })
})
