// @vitest-environment happy-dom
// UI regression tests for Pelago v0.1.20 Event Rules & Local Webhook fixes: P0-11, P1-32, and P1-3.
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ZtcEventRoute,
  ZtcEventRouteAction,
  ZtcEventTrace
} from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventRouteEditor } from './ZtcEventRouteEditor'
import { ZtcEventRuleEditorDialog } from './ZtcEventRuleEditorDialog'
import { ZtcEventRunCommandActionFields } from './ZtcEventRunCommandActionFields'
import { ZtcEventRunPipelineActionFields } from './ZtcEventRunPipelineActionFields'
import { ZtcEventTraceSheet } from './ZtcEventTraceSheet'
import { ZtcLocalWebhookCard } from './ZtcLocalWebhookCard'
import { consumeFocusedPipelineRun } from '../pelago-pipelines/pelago-pipeline-run-focus'

const uiMocks = vi.hoisted(() => ({
  getTrace: vi.fn(),
  replayEvent: vi.fn(),
  getWebhookStatus: vi.fn(),
  configureWebhook: vi.fn(),
  upsertRule: vi.fn()
}))

vi.mock('./ztc-events-client', () => ({
  getZtcEventTrace: (...args: unknown[]) => uiMocks.getTrace(...args),
  replayZtcEvent: (...args: unknown[]) => uiMocks.replayEvent(...args),
  getZtcWebhookStatus: (...args: unknown[]) => uiMocks.getWebhookStatus(...args),
  configureZtcWebhook: (...args: unknown[]) => uiMocks.configureWebhook(...args),
  upsertZtcEventRule: (...args: unknown[]) => uiMocks.upsertRule(...args)
}))
vi.mock('../automations/hosts/automation-host-client', () => ({
  listAutomationsForTarget: vi.fn(async () => [])
}))
vi.mock('../ztc-dashboard/ztc-cards-client', () => ({
  listZtcCards: vi.fn(async () => ({ cards: [] }))
}))

afterEach(() => {
  cleanup()
  uiMocks.getTrace.mockReset()
  uiMocks.replayEvent.mockReset()
  uiMocks.getWebhookStatus.mockReset()
  uiMocks.configureWebhook.mockReset()
  uiMocks.upsertRule.mockReset()
  delete (window as { api?: unknown }).api
})

describe('Pelago v0.1.20 Event Rules & Local Webhook UI Fixes', () => {
  it('does not display a late trace under another event or reopen it after replay', async () => {
    const trace = (id: string) => ({
      trace: {
        correlationId: id,
        dispatches: [],
        events: [
          {
            eventId: id,
            correlationId: id,
            source: `source-${id}`,
            rootKey: id,
            depth: 0,
            type: 'custom',
            occurredAt: Date.now(),
            payload: {},
            result: {}
          }
        ]
      }
    })
    const older = Promise.withResolvers<ReturnType<typeof trace>>()
    const replay = Promise.withResolvers<{ event: { correlationId: string } }>()
    uiMocks.getTrace.mockReturnValueOnce(older.promise).mockResolvedValueOnce(trace('current'))
    uiMocks.replayEvent.mockReturnValueOnce(replay.promise)
    const onReplayed = vi.fn()
    const sheet = (id: string | null) => (
      <ZtcEventTraceSheet correlationId={id} onClose={vi.fn()} onReplayed={onReplayed} />
    )
    const view = render(sheet('older'))
    view.rerender(sheet('current'))
    expect(await screen.findByText('source-current')).toBeTruthy()
    await act(async () => {
      older.resolve(trace('older'))
      await older.promise
    })
    expect(screen.queryByText('source-older')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }))
    view.rerender(sheet(null))
    await act(async () => {
      replay.resolve({ event: { correlationId: 'late' } })
      await replay.promise
    })
    expect(onReplayed).not.toHaveBeenCalled()
  })

  it('[P0-11] renders workspace selector, subfolder cwd, and timeout inputs for run_command action', () => {
    const onChange = vi.fn()
    render(
      <ZtcEventRunCommandActionFields
        action={{ kind: 'run_command', command: 'echo ok', cwd: 'apps', timeoutMs: 15000 }}
        onChange={onChange}
      />
    )
    expect(screen.getByDisplayValue('echo ok')).toBeTruthy()
    expect(screen.getByDisplayValue('apps')).toBeTruthy()
    expect(screen.getByDisplayValue('15000')).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue('15000'), { target: { value: '20000' } })
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 20000 }))
  })

  it('[P1-3] keeps run_command timeoutMs draft editable while typing or backspacing and clamps on blur', () => {
    let action: Extract<ZtcEventRouteAction, { kind: 'run_command' }> = {
      kind: 'run_command',
      command: 'echo ok'
    }
    const Harness = () => {
      const [current, setCurrent] = useState(action)
      return (
        <ZtcEventRunCommandActionFields
          action={current}
          onChange={(next) => {
            if (next.kind === 'run_command') {
              action = next
              setCurrent(next)
            }
          }}
        />
      )
    }
    render(<Harness />)
    const timeoutInput = screen.getByPlaceholderText('Longest run in ms (30000)') as HTMLInputElement

    fireEvent.change(timeoutInput, { target: { value: '3' } })
    expect(timeoutInput.value).toBe('3')
    expect(action.timeoutMs).toBeUndefined()

    fireEvent.change(timeoutInput, { target: { value: '30000' } })
    expect(timeoutInput.value).toBe('30000')
    expect(action.timeoutMs).toBe(30000)

    fireEvent.change(timeoutInput, { target: { value: '150' } })
    expect(timeoutInput.value).toBe('150')
    fireEvent.blur(timeoutInput)
    expect(action.timeoutMs).toBe(500)
    expect(timeoutInput.value).toBe('500')

    fireEvent.change(timeoutInput, { target: { value: '250000' } })
    expect(timeoutInput.value).toBe('250000')
    fireEvent.blur(timeoutInput)
    expect(action.timeoutMs).toBe(120_000)
    expect(timeoutInput.value).toBe('120000')

    fireEvent.change(timeoutInput, { target: { value: '' } })
    expect(timeoutInput.value).toBe('')
    expect(action.timeoutMs).toBeUndefined()
  })

  it('[P1-32] syncs run_pipeline inputTemplate rows when external props change', () => {
    const { rerender } = render(
      <ZtcEventRunPipelineActionFields
        action={{
          kind: 'run_pipeline',
          pipelineId: 'pipe-1',
          inputTemplate: { repo: '{{payload.repo}}' }
        }}
        onChange={() => {}}
      />
    )
    expect(screen.getByDisplayValue('repo')).toBeTruthy()
    expect(screen.getByDisplayValue('{{payload.repo}}')).toBeTruthy()

    rerender(
      <ZtcEventRunPipelineActionFields
        action={{
          kind: 'run_pipeline',
          pipelineId: 'pipe-1',
          inputTemplate: { branch: '{{payload.branch}}' }
        }}
        onChange={() => {}}
      />
    )
    expect(screen.getByDisplayValue('branch')).toBeTruthy()
    expect(screen.getByDisplayValue('{{payload.branch}}')).toBeTruthy()
  })

  it('[P1-32] shows Open Pipeline Run link & untrusted warning in Trace sheet and honest Copy PowerShell button on Windows', async () => {
    const now = Date.now()
    const trace: ZtcEventTrace = {
      correlationId: 'corr-1',
      events: [
        {
          eventId: 'e-1',
          type: 'webhook.received',
          source: 'webhook.local',
          occurredAt: now,
          correlationId: 'corr-1',
          rootKey: 'webhook:e-1',
          depth: 0,
          payload: { repo: 'pelago' },
          result: { status: 'ok' }
        }
      ],
      dispatches: [
        {
          dispatchId: 'd-1',
          eventId: 'e-1',
          correlationId: 'corr-1',
          ruleId: 'rule-1',
          ruleName: 'Webhook SOP',
          routeId: 'r-1',
          routeName: 'Webhook SOP',
          actionKind: 'run_pipeline',
          status: 'ok',
          summary: 'Started SOP pipeline run (run-abc-123)',
          metadata: {
            runId: 'run-abc-123',
            pipelineId: 'pipe-1',
            warning: 'Untrusted event source: shell gate(s) will be blocked.'
          },
          startedAt: now,
          finishedAt: now + 5
        }
      ]
    }
    uiMocks.getTrace.mockResolvedValue({ trace })
    const r1 = render(
      <ZtcEventTraceSheet correlationId="corr-1" onClose={() => {}} />
    )
    await waitFor(() => expect(screen.getByText(/Untrusted event source/i)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /Open Workflow Run/i }))
    expect(consumeFocusedPipelineRun()).toBe('run-abc-123')
    r1.unmount()

    // Windows platform displays honest "Copy PowerShell" label (with secondary "Copy curl").
    ;(window as { api?: unknown }).api = { platform: { get: () => ({ platform: 'win32' }) } }
    render(
      <ZtcLocalWebhookCard
        webhook={{
          enabled: true,
          listening: true,
          host: '127.0.0.1',
          port: 41234,
          url: 'http://127.0.0.1:41234/webhook',
          tokenPreview: 'tok_***'
        }}
        onChanged={async () => {}}
      />
    )
    expect(screen.getByRole('button', { name: /Copy PowerShell/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Copy curl/i })).toBeTruthy()
  })

  it('[P2 D-11] localizes pipeline.run.canceled chip, updates unedited route name on action switch, and supports Reveal/Hide + full token + Copy Token', async () => {
    // 1. pipeline.run.canceled renders localized chip label instead of raw key.
    const rDialog = render(
      <ZtcEventRuleEditorDialog
        open
        editing={null}
        bots={[]}
        target={{ kind: 'local' }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'More…' }))
    expect(screen.getByRole('button', { name: 'Pipeline Canceled' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'pipeline.run.canceled' })).toBeNull()
    rDialog.unmount()

    // 2. Switching Action Type updates default route name but preserves manually edited custom name.
    let route: ZtcEventRoute = {
      id: 'route-1',
      name: 'Wake Bot on Match',
      action: { kind: 'wake_bot', botId: '', promptTemplate: 'Hi' }
    }
    const RouteHarness = () => {
      const [current, setCurrent] = useState(route)
      return (
        <ZtcEventRouteEditor
          route={current}
          bots={[]}
          cards={[]}
          automations={[]}
          canRemove
          onChange={(next) => {
            route = next
            setCurrent(next)
          }}
          onRemove={vi.fn()}
        />
      )
    }
    const rRoute = render(<RouteHarness />)
    const actionSelect = screen.getAllByRole('combobox')[0]!
    fireEvent.click(actionSelect)
    fireEvent.click(await screen.findByText('Message you on Feishu or Telegram'))
    expect(route.name).toBe('Message you on Feishu or Telegram')

    // Manually edit route name -> subsequent action switch preserves custom name.
    const nameInput = screen.getByPlaceholderText('Name this action, for example: ask an employee to look')
    fireEvent.change(nameInput, { target: { value: 'Custom P0 Escalation' } })
    fireEvent.click(screen.getAllByRole('combobox')[0]!)
    fireEvent.click(await screen.findByText('Run a command on this computer'))
    expect(route.name).toBe('Custom P0 Escalation')
    rRoute.unmount()

    // 3. ZtcLocalWebhookCard toggles Reveal <-> Hide, renders full non-truncated token, and copies token in 1 click.
    const fullToken = 'pelago_local_webhook_secret_token_9876543210abcdef'
    uiMocks.getWebhookStatus.mockResolvedValue({
      webhook: {
        enabled: true,
        listening: true,
        host: '127.0.0.1',
        port: 47831,
        url: 'http://127.0.0.1:47831/events/<topic>',
        tokenPreview: 'pela***def',
        token: fullToken
      }
    })
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    render(
      <ZtcLocalWebhookCard
        webhook={{
          enabled: true,
          listening: true,
          host: '127.0.0.1',
          port: 47831,
          url: 'http://127.0.0.1:47831/events/<topic>',
          tokenPreview: 'pela***def'
        }}
        onChanged={async () => {}}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    const revealedEl = await screen.findByTestId('ztc-webhook-revealed-token')
    expect(revealedEl.textContent).toBe(fullToken)
    expect(revealedEl.className).toContain('break-all')
    expect(revealedEl.className).not.toContain('truncate')

    fireEvent.click(screen.getByRole('button', { name: 'Copy access key' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(fullToken))

    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByTestId('ztc-webhook-revealed-token')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reveal' })).toBeTruthy()
  })
})
