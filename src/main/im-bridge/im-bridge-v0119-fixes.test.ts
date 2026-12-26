// Regression tests for v0.1.19 IM Bridge fixes: gate_escalated push alerts, /pipeline approve & reject, and Feishu proxy honoring.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoPipelineRun } from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import * as envProxyMod from '../model-fabric/model-fabric-env-proxy'
import * as mainHttpClientMod from '../network/http-client'
import * as ssrfPrecheckMod from '../security/proxied-url-ssrf-precheck'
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

  it('always routes env-proxy requests through defaultEnvProxyFetch even when Electron proxySession exists and returns DIRECT or useSystemProxy is false', async () => {
    const prevHttpsProxy = process.env.HTTPS_PROXY
    const prevNoProxy = process.env.NO_PROXY
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7890'
    delete process.env.NO_PROXY
    try {
      vi.spyOn(ssrfPrecheckMod, 'assertProxiedUrlSsrfPrecheck').mockImplementation(async (rawUrl) => ({
        url: new URL(rawUrl),
        isLoopback: false
      }))
      const envFetchSpy = vi.fn(async () => new Response('env-proxy-ok', { status: 200 }))
      vi.spyOn(envProxyMod, 'createDefaultEnvProxyFetch').mockReturnValue(envFetchSpy)

      const httpClientFetchSpy = vi.fn(async () => new Response('electron-net-ok', { status: 200 }))
      const resolveProxySpy = vi.fn(async () => 'DIRECT')
      vi.spyOn(mainHttpClientMod, 'getMainHttpClient').mockReturnValue({
        proxySession: () => ({ resolveProxy: resolveProxySpy }),
        fetch: httpClientFetchSpy
      } as never)

      // 1. useSystemProxy=true, proxySession returns DIRECT -> MUST use defaultEnvProxyFetch (NOT httpClient.fetch!)
      const fetchWithSystem = proxyFetchMod.createImUpstreamFetch({ useSystemProxy: true })
      const resDirect = await fetchWithSystem({
        url: 'https://api.telegram.org/bot123/getMe',
        method: 'GET',
        headers: {}
      })
      expect(await resDirect.text()).toBe('env-proxy-ok')
      expect(resolveProxySpy).toHaveBeenCalledTimes(1)
      expect(envFetchSpy).toHaveBeenCalledTimes(1)
      expect(httpClientFetchSpy).not.toHaveBeenCalled()

      // 2. useSystemProxy=false, proxySession present -> MUST still use defaultEnvProxyFetch (NOT httpClient.fetch!)
      resolveProxySpy.mockResolvedValue('PROXY 127.0.0.1:9999')
      const fetchNoSystem = proxyFetchMod.createImUpstreamFetch({ useSystemProxy: false })
      const resNoSystem = await fetchNoSystem({
        url: 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
        method: 'POST',
        headers: {}
      })
      expect(await resNoSystem.text()).toBe('env-proxy-ok')
      expect(envFetchSpy).toHaveBeenCalledTimes(2)
      expect(httpClientFetchSpy).not.toHaveBeenCalled()

      // 3. useSystemProxy=true, proxySession returns non-DIRECT proxy -> uses httpClient.fetch
      const resSystem = await fetchWithSystem({
        url: 'https://api.telegram.org/bot123/getMe',
        method: 'GET',
        headers: {}
      })
      expect(await resSystem.text()).toBe('electron-net-ok')
      expect(httpClientFetchSpy).toHaveBeenCalledTimes(1)
      expect(envFetchSpy).toHaveBeenCalledTimes(2)
    } finally {
      if (prevHttpsProxy === undefined) {
        delete process.env.HTTPS_PROXY
      } else {
        process.env.HTTPS_PROXY = prevHttpsProxy
      }
      if (prevNoProxy === undefined) {
        delete process.env.NO_PROXY
      } else {
        process.env.NO_PROXY = prevNoProxy
      }
    }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
