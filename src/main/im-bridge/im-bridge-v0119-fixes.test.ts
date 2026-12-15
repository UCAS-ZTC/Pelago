// Regression tests for v0.1.19 IM Bridge fixes: gate_escalated push alerts, /pipeline approve & reject, and Feishu proxy honoring.
import { describe, expect, it, vi } from 'vitest'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoPipelineRun } from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { classifyBuiltInImPush } from './im-bridge-event-push'
import { parseImSlashCommand } from './im-bridge-inbound-types'
import {
  handleImPipelineCommand,
  type ImPipelineCommandDeps
} from './im-bridge-pipeline-command'
import * as proxyFetchMod from './im-bridge-proxy-fetch'
import { ImBridgeChannelTransports } from './im-bridge-channel-transports'

function makeDummyRun(status: PelagoPipelineRun['status']): PelagoPipelineRun {
  return {
    runId: 'prun_esc_1',
    pipelineId: 'pipe-audit',
    pipelineVersion: 1,
    pipelineName: 'Audit SOP',
    status,
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    correlationId: 'corr_1',
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: null,
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0.01,
    startedAt: 1,
    settledAt: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('v0.1.19 IM Bridge Fixes', () => {
  it('classifies pipeline.run.paused (gate_escalated) into failFastAlerts with actionable slash commands', () => {
    const escalatedEvent: ZtcEventEnvelope = {
      eventId: 'ev_esc_1',
      type: 'pipeline.run.paused',
      source: 'pipeline:pipe-audit',
      occurredAt: Date.now(),
      correlationId: 'corr_1',
      rootKey: 'prun_esc_1',
      depth: 1,
      subject: 'prun_esc_1',
      payload: {
        runId: 'prun_esc_1',
        pipelineId: 'pipe-audit',
        pipelineName: 'Audit SOP',
        pausedReason: 'gate_escalated',
        prompt: 'Grounding gate failed after 2 iterations'
      },
      result: { ok: false, status: 'input-required', pausedReason: 'gate_escalated' }
    }
    const push = classifyBuiltInImPush(escalatedEvent, [])
    expect(push).not.toBeNull()
    expect(push?.toggle).toBe('failFastAlerts')
    expect(push?.title).toContain('Audit SOP')
    expect(push?.body).toContain('/pipeline approve prun_esc_1')
    expect(push?.body).toContain('/pipeline resume prun_esc_1')
    expect(push?.body).toContain('/pipeline reject prun_esc_1')

    const ownerPaused: ZtcEventEnvelope = {
      ...escalatedEvent,
      payload: { ...escalatedEvent.payload, pausedReason: 'owner_paused' }
    }
    expect(classifyBuiltInImPush(ownerPaused, [])).toBeNull()
  })

  it('handles /pipeline approve and /pipeline reject via deps.decideGate', async () => {
    const decideGate = vi.fn(async (_runId: string, decision: 'approved' | 'rejected') =>
      makeDummyRun(decision === 'approved' ? 'working' : 'failed')
    )
    const deps: ImPipelineCommandDeps = {
      listPipelines: async () => [],
      listRuns: async () => [],
      getRun: async () => null,
      startRun: async () => makeDummyRun('working'),
      pauseRun: async () => null,
      resumeRun: async () => null,
      decideGate,
      cancelRun: async () => null
    }

    const approveReply = await handleImPipelineCommand(
      deps,
      parseImSlashCommand('/pipeline approve prun_esc_1 Ship it')!
    )
    expect(decideGate).toHaveBeenCalledWith('prun_esc_1', 'approved', 'Ship it')
    expect(approveReply.replyText).toContain('Approved prun_esc_1')

    const rejectReply = await handleImPipelineCommand(
      deps,
      parseImSlashCommand('/pipeline reject prun_esc_1 Bad numbers')!
    )
    expect(decideGate).toHaveBeenCalledWith('prun_esc_1', 'rejected', 'Bad numbers')
    expect(rejectReply.replyText).toContain('Rejected prun_esc_1')

    const helpReply = await handleImPipelineCommand(deps, parseImSlashCommand('/pipeline unknown')!)
    expect(helpReply.replyText).toContain('approve <run-id>')
    expect(helpReply.replyText).toContain('reject <run-id>')
  })

  it('enables useSystemProxy by default for Feishu transport upstream fetch', () => {
    const spy = vi.spyOn(proxyFetchMod, 'createImUpstreamFetch')
    const transports = new ImBridgeChannelTransports({
      onInboundMessage: async () => undefined,
      onCallbackTap: async () => ({ ok: true, toastType: 'info', toastText: 'ok' }),
      onTelegramUsernameLearned: () => undefined,
      onStatusChanged: () => undefined
    })
    const cfg = defaultImBridgeConfigFile()
    cfg.feishu.enabled = true
    cfg.feishu.appId = 'cli_test_app'
    transports.reconcile(cfg, { feishu: 'test-feishu-placeholder-val', telegram: null })
    expect(spy).toHaveBeenCalledWith({ useSystemProxy: true })
    transports.stopAll()
    spy.mockRestore()
  })
})
