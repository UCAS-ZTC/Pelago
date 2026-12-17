// @vitest-environment happy-dom
// UI regression tests for Pelago v0.1.20 Event Rules & Local Webhook fixes: P0-11, P1-32, and P1-3.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ZtcEventRouteAction, ZtcEventTrace } from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventRunCommandActionFields } from './ZtcEventRunCommandActionFields'
import { ZtcEventRunPipelineActionFields } from './ZtcEventRunPipelineActionFields'
import { ZtcEventTraceSheet } from './ZtcEventTraceSheet'
import { ZtcLocalWebhookCard } from './ZtcLocalWebhookCard'
import { consumeFocusedPipelineRun } from '../pelago-pipelines/pelago-pipeline-run-focus'

const uiMocks = vi.hoisted(() => ({
  getTrace: vi.fn(),
  replayEvent: vi.fn()
}))

vi.mock('./ztc-events-client', () => ({
  getZtcEventTrace: (...args: unknown[]) => uiMocks.getTrace(...args),
  replayZtcEvent: (...args: unknown[]) => uiMocks.replayEvent(...args)
}))

afterEach(() => {
  cleanup()
  uiMocks.getTrace.mockReset()
  uiMocks.replayEvent.mockReset()
  delete (window as { api?: unknown }).api
})

describe('Pelago v0.1.20 Event Rules & Local Webhook UI Fixes', () => {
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
    const timeoutInput = screen.getByPlaceholderText('Timeout ms (30000)') as HTMLInputElement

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
    fireEvent.click(screen.getByRole('button', { name: /Open Pipeline Run/i }))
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
})
