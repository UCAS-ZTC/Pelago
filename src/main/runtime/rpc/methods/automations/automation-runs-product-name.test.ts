// Regression test for D125:
// automation.runs must apply product-name sanitization (withProductName) on the runId and
// preview branches just like the paged and full-list branches.
import { describe, expect, it } from 'vitest'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import type { RpcContext } from '../../core'
import { AUTOMATION_METHODS } from './automations'

const NOW = Date.parse('2026-12-01T10:00:00Z')

const LEGACY_RUN: AutomationRun = {
  id: 'run-legacy-1',
  automationId: 'auto-1',
  title: 'Nightly Check',
  scheduledFor: NOW,
  status: 'dispatch_failed',
  trigger: 'scheduled',
  workspaceId: 'ws-1',
  sessionKind: 'chat',
  chatSessionId: 'chat-1',
  terminalSessionId: null,
  terminalPaneKey: null,
  terminalPtyId: null,
  outputSnapshot: null,
  precheckResult: null,
  usage: null,
  error: 'Orca could not reach Model Fabric via local Magpie.',
  startedAt: NOW,
  dispatchedAt: NOW,
  createdAt: NOW
}

describe('automation.runs sanitizes product names on runId and preview paths (D125)', () => {
  const runsMethod = AUTOMATION_METHODS.find((m) => m.name === 'automation.runs')!
  const context = {
    requestId: 'req-1',
    runtime: {
      showAutomationRun: () => LEGACY_RUN,
      listAutomationRunsPage: () => ({ runs: [LEGACY_RUN], nextCursor: null }),
      listAutomationRuns: () => [LEGACY_RUN]
    }
  } as unknown as RpcContext

  it('sanitizes run.error when fetching a single run by runId', async () => {
    const res = (await runsMethod.handler(
      { automationId: 'auto-1', runId: 'run-legacy-1' } as never,
      context
    )) as { run: AutomationRun }

    expect(res.run.error).toContain('Pelago')
    expect(res.run.error).toContain('Model Routing Center')
    expect(res.run.error).not.toContain('Orca')
    expect(res.run.error).not.toContain('Model Fabric')
    expect(res.run.error).not.toContain('Magpie')
  })

  it('sanitizes run.error when fetching a preview runs page', async () => {
    const res = (await runsMethod.handler(
      { automationId: 'auto-1', preview: true, limit: 10 } as never,
      context
    )) as { runs: AutomationRun[] }

    expect(res.runs).toHaveLength(1)
    expect(res.runs[0]!.error).toContain('Pelago')
    expect(res.runs[0]!.error).toContain('Model Routing Center')
    expect(res.runs[0]!.error).not.toContain('Orca')
    expect(res.runs[0]!.error).not.toContain('Model Fabric')
    expect(res.runs[0]!.error).not.toContain('Magpie')
  })
})
