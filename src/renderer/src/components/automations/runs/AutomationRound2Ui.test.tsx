// @vitest-environment happy-dom
// Round-2 UI TDD tests for items 1, 9, 10, 11, 12:
// scheduled-only overlap wording, invalid limit input errors, resume paused bot button,
// active-today-only needs_owner banner with host target routing, and hiding 0-run Today summary bar.
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import type { AutomationDraft } from '../authoring/AutomationEditorDialog'
import { AutomationLimitsSection } from '../authoring/AutomationLimitsSection'
import { DEFAULT_AUTOMATION_LIMITS_DRAFT } from '../authoring/automation-limits-draft'
import { AutomationsTodaySummaryBar } from '../listing/AutomationsTodaySummaryBar'
import { AutomationRunOutcomeSection } from './AutomationRunOutcomeSection'
import { PelagoNeedsYouAutomationActions } from '../../ztc-dashboard/PelagoNeedsYouAutomationActions'

const callRuntimeRpcMock = vi.fn(async (..._args: unknown[]) => ({ resolved: true, count: 1 }))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, defaultValue: string, vars?: Record<string, unknown>) =>
    defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ''))
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))

vi.mock('@/components/pelago-org/PelagoDeliverableFileChip', () => ({
  PelagoDeliverableFileChip: ({ filePath }: { filePath: string }) =>
    React.createElement('span', { 'data-chip': filePath }, filePath)
}))

function makeDraft(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    name: 'Daily Brief',
    prompt: 'Summarize',
    agentId: 'pelago-direct',
    extraAgentArgs: '',
    bot: null,
    projectId: '',
    workspaceMode: 'existing',
    workspaceId: '',
    baseBranch: '',
    reuseSession: false,
    precheckCommand: '',
    precheckTimeoutSeconds: '60',
    preset: 'daily',
    time: '09:00',
    dayOfWeek: '1',
    customSchedule: '',
    savedSchedule: null,
    missedRunGraceMinutes: '720',
    scheduleWarning: null,
    ...DEFAULT_AUTOMATION_LIMITS_DRAFT,
    ...overrides
  }
}

function makeRun(overrides: Partial<AutomationRun> = {}): AutomationRun {
  return {
    id: 'run-r2-1',
    automationId: 'auto-r2-1',
    trigger: 'scheduled',
    status: 'completed',
    title: 'Morning Brief',
    scheduledFor: Date.now(),
    createdAt: Date.now(),
    startedAt: Date.now(),
    dispatchedAt: Date.now(),
    workspaceId: 'ws-1',
    workspaceDisplayName: 'Home',
    sessionKind: 'chat',
    chatSessionId: 'chat-1',
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    ...overrides
  }
}

describe('Task F Round 2 UI fixes', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    host = document.createElement('div')
    document.body.appendChild(host)
    callRuntimeRpcMock.mockClear()
  })

  afterEach(() => {
    host.remove()
  })

  it('Item 12: hides Today summary bar when total runs today is 0', () => {
    const root = createRoot(host)
    act(() => {
      root.render(
        React.createElement(AutomationsTodaySummaryBar, {
          summary: {
            dayKey: '2026-12-30',
            total: 0,
            achieved: 0,
            nothingToDo: 0,
            needsOwner: 0,
            notSaid: 0,
            failed: 0,
            totalCostUsd: null
          }
        })
      )
    })
    expect(host.querySelector('[data-automations-today-summary]')).toBeNull()
    act(() => root.unmount())
  })

  it('Item 1 & Item 9: AutomationLimitsSection clarifies scheduled-only overlap and shows inline validation error for invalid inputs', () => {
    const root = createRoot(host)
    act(() => {
      root.render(
        React.createElement(AutomationLimitsSection, {
          draft: makeDraft({ maxRunCostUsd: '-2', maxRunDurationMinutes: '0' }),
          targetBot: null,
          onDraftChange: () => {}
        })
      )
    })
    // Open the collapsible if not already open.
    const trigger = host.querySelector('[data-automation-limits-trigger]') as HTMLButtonElement | null
    if (trigger && trigger.getAttribute('aria-expanded') !== 'true') {
      act(() => trigger.click())
    }
    const text = host.textContent ?? ''
    expect(text).toMatch(/event/i)
    expect(host.querySelectorAll('[data-automation-limit-error]').length).toBeGreaterThanOrEqual(2)
    act(() => root.unmount())
  })

  it('Item 10: PelagoNeedsYouAutomationActions offers a Resume button when other tasks are paused today', () => {
    const onPauseBotToday = vi.fn()
    const root = createRoot(host)
    act(() => {
      root.render(
        React.createElement(PelagoNeedsYouAutomationActions as React.ComponentType<Record<string, unknown>>, {
          record: {
            automationId: 'auto-1',
            automationName: 'Inbox',
            botId: 'bot-1',
            botName: 'Analyst',
            runId: 'run-1',
            sessionId: 'chat-1',
            dayKey: '2026-12-30',
            summary: 'Need approval',
            needs: 'Approve invoice',
            createdAt: Date.now(),
            otherTasksPausedToday: true
          },
          busy: false,
          onResolve: vi.fn(),
          onPauseBotToday,
          onResumeBotToday: vi.fn()
        })
      )
    })
    const resumeBtn = host.querySelector(
      '[data-pelago-automation-resume-bot-today="bot-1"]'
    ) as HTMLButtonElement | null
    expect(resumeBtn).not.toBeNull()
    act(() => root.unmount())
  })

  it('Item 11: hides active Waiting-on-you banner for old/resolved runs and sends resolve RPC to the run host target', async () => {
    const root = createRoot(host)
    const oldRun = makeRun({
      outcome: 'needs_owner',
      outcomeSummary: 'Cookie expired yesterday',
      outcomeNeeds: 'Please sign in again'
    })

    // 1. Not actively paused today -> must NOT render the active alert banner or "Handled, continue" button.
    act(() => {
      root.render(
        React.createElement(AutomationRunOutcomeSection as React.ComponentType<Record<string, unknown>>, {
          run: oldRun,
          isNeedsOwnerActiveToday: false,
          hostTarget: { kind: 'environment', environmentId: 'env-remote-1' }
        })
      )
    })
    expect(host.querySelector('[data-automation-run-needs-owner]')).toBeNull()
    expect(host.textContent).toContain('Cookie expired yesterday')

    // 2. Actively paused today on a remote host -> clicking button calls RPC with that remote host target!
    act(() => {
      root.render(
        React.createElement(AutomationRunOutcomeSection as React.ComponentType<Record<string, unknown>>, {
          run: oldRun,
          isNeedsOwnerActiveToday: true,
          hostTarget: { kind: 'environment', environmentId: 'env-remote-1' }
        })
      )
    })
    const btn = host.querySelector('[data-automation-run-needs-owner] button') as HTMLButtonElement | null
    expect(btn).not.toBeNull()
    await act(async () => {
      btn!.click()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: 'env-remote-1' },
      'automation.needsOwner.resolve',
      { automationId: 'auto-r2-1' }
    )
    act(() => root.unmount())
  })
})
