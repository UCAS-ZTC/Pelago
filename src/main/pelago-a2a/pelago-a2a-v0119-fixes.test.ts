// Regression tests for v0.1.19 A2A v0.2.5 compliance (history, SSE status-update, topic mapping, persistent rate limiter, version).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  PelagoA2aClientTokenMeta,
  PelagoA2aServerConfig
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun,
  PelagoPipelineTrajectoryEvent
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import {
  projectPipelineRunToA2aTask,
  resolvePelagoA2aAppVersion
} from './pelago-a2a-card-projector'
import { createPelagoA2aRateLimitStore } from './pelago-a2a-rate-limit-store'
import { PelagoA2aHttpServer } from './pelago-a2a-server'
import { parseInboundA2aSendParams } from './pelago-a2a-server-handlers'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

const tempDirs: string[] = []
const closers: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()?.()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeVault(tokens: Record<string, string>): PelagoA2aSecretVault {
  return {
    getServerToken: async (id) => tokens[id] ?? null,
    setServerToken: async () => undefined,
    deleteServerToken: async () => undefined,
    getPeerToken: async () => null,
    setPeerToken: async () => undefined,
    deletePeerToken: async () => undefined,
    listAllSecrets: async () => Object.values(tokens),
    protection: async () => 'sealed'
  }
}

function makeRun(runId: string): PelagoPipelineRun {
  const now = Date.now()
  return {
    runId,
    pipelineId: 'a2a-readonly-brief',
    pipelineName: 'Read-Only Brief',
    pipelineVersion: 1,
    status: 'completed',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'a2a',
    provenance: 'external',
    actsForOwner: false,
    initiatedByBotId: null,
    parentRunId: null,
    pipelineDepth: 0,
    correlationId: `ctx-${runId}`,
    worktreeId: null,
    dryRunSinks: false,
    modelOverrides: [],
    input: { topic: 'AI Safety', text: 'AI Safety' },
    state: {},
    cursor: {
      completedNodeIds: ['s1'],
      loopIterations: {},
      a2aCallerTokenId: 'tok-1',
      totalStepExecutions: 1
    },
    output: { summary: 'Brief ready' },
    errorMessage: null,
    totalCostUsd: 0.005,
    artifactIds: [],
    startedAt: now,
    updatedAt: now + 50,
    settledAt: now + 50,
    createdAt: now
  }
}

describe('v0.1.19 A2A v0.2.5 Compliance & Persistence Fixes', () => {
  it('populates input.topic on plain-text A2A messages and updates fallback app version', () => {
    const token: PelagoA2aClientTokenMeta = {
      tokenId: 'tok-1',
      label: 'Partner',
      tokenTail: '••••1234',
      allowedSkillIds: ['a2a-readonly-brief'],
      maxRequestsPerHour: 10,
      maxCostUsdPerRun: 1,
      enabled: true,
      createdAt: 1,
      lastUsedAt: null
    }
    const parsed = parseInboundA2aSendParams(
      {
        metadata: { skillId: 'a2a-readonly-brief' },
        message: { role: 'user', parts: [{ kind: 'text', text: 'Q4 Market Overview' }] }
      },
      token,
      ['a2a-readonly-brief'],
      1
    )
    expect(parsed.input.text).toBe('Q4 Market Overview')
    expect(parsed.input.prompt).toBe('Q4 Market Overview')
    expect(parsed.input.topic).toBe('Q4 Market Overview')
    expect(resolvePelagoA2aAppVersion()).not.toBe('0.1.11')
  })

  it('emits scrubbed state-transition history in projectPipelineRunToA2aTask', () => {
    const run = makeRun('run-hist-1')
    const trajectory: PelagoPipelineTrajectoryEvent[] = [
      {
        seq: 1,
        eventId: 'ev-1',
        runId: run.runId,
        stepExecId: 'se-1',
        nodeId: 's1',
        iteration: 1,
        kind: 'step_completed',
        summary: 'Completed step from /Users/alice/private.txt',
        data: {},
        createdAt: Date.now()
      }
    ]
    const task = projectPipelineRunToA2aTask({ run, artifacts: [], secrets: [], trajectory })
    expect(task.history).toBeDefined()
    expect(task.history!.length).toBeGreaterThanOrEqual(2)
    expect(task.history![0]?.role).toBe('user')
    expect(task.history![1]?.role).toBe('agent')
    expect(JSON.stringify(task.history)).not.toContain('/Users/alice/')
  })

  it('emits A2A v0.2.5 status-update SSE frames and persists token rate limits across server restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-a2a-rl-'))
    tempDirs.push(dir)
    const rateLimitStore = createPelagoA2aRateLimitStore(join(dir, 'ratelimit.json'))
    const rawToken = 'test-a2a-partner-credential-alpha-01'
    const vault = makeVault({ 'tok-1': rawToken })
    const def: PelagoPipelineDefinition = {
      pipelineId: 'a2a-readonly-brief',
      name: 'Brief',
      description: null,
      ownerBotId: null,
      enabled: true,
      version: 1,
      defaultState: {},
      maxTotalCostUsd: 1,
      maxDurationMs: 30_000,
      maxConcurrentRuns: 2,
      cooldownMs: 0,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 's1',
            kind: 'agent_step',
            title: 'Draft',
            botTarget: '$chief',
            executionMode: 'direct_http',
            promptTemplate: 'Brief on {{input.topic}}'
          }
        ]
      },
      schedule: null,
      createdAt: 1,
      updatedAt: 1
    }
    const serverConfig: PelagoA2aServerConfig = {
      enabled: true,
      bindHost: '127.0.0.1',
      port: 0,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'Test Co',
      companyDescription: 'Test',
      exposedPipelineIds: ['a2a-readonly-brief'],
      tokens: [
        {
          tokenId: 'tok-1',
          label: 'Limited',
          tokenTail: '••••01',
          allowedSkillIds: ['a2a-readonly-brief'],
          maxRequestsPerHour: 1,
          maxCostUsdPerRun: 1,
          enabled: true,
          createdAt: 1,
          lastUsedAt: null
        }
      ]
    }
    const mkServer = () =>
      new PelagoA2aHttpServer({
        getConfig: async () => serverConfig,
        listDefinitions: async () => [def],
        startExternalPipelineRun: async () => makeRun('run-sse-1'),
        waitForRun: async () => makeRun('run-sse-1'),
        getRun: async () => makeRun('run-sse-1'),
        cancelRun: async () => makeRun('run-sse-1'),
        getArtifacts: async () => [],
        listTrajectory: async () => [],
        collectSecrets: async () => [],
        rateLimitStore,
        vault,
        appVersion: '0.1.19'
      })

    const server1 = mkServer()
    closers.push(() => server1.stop())
    await server1.applyConfig(serverConfig)
    const sseRes = await fetch(server1.getStatus().endpointUrl!, {
      method: 'POST',
      headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'stream-1',
        method: 'message/stream',
        params: {
          metadata: { skillId: 'a2a-readonly-brief' },
          message: { role: 'user', parts: [{ kind: 'text', text: 'Cloud Ops' }] }
        }
      })
    })
    expect(sseRes.status).toBe(200)
    const body = await sseRes.text()
    expect(body).toContain('"kind":"status-update"')
    expect(body).toContain('"taskId":"run-sse-1"')
    expect(body).toContain('"final":true')
    await server1.stop()

    // Restart with a fresh server instance backed by the same rateLimitStore:
    // read/poll (`tasks/get`) stays allowed on the separate read limiter, while a 2nd submission hits 429!
    const server2 = mkServer()
    closers.push(() => server2.stop())
    await server2.applyConfig(serverConfig)
    const pollAfterRestart = await fetch(server2.getStatus().endpointUrl!, {
      method: 'POST',
      headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'after-restart-poll',
        method: 'tasks/get',
        params: { id: 'run-sse-1' }
      })
    })
    expect(pollAfterRestart.status).toBe(200)

    const submitAfterRestart = await fetch(server2.getStatus().endpointUrl!, {
      method: 'POST',
      headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'after-restart-send',
        method: 'message/send',
        params: {
          metadata: { skillId: 'a2a-readonly-brief' },
          message: { role: 'user', parts: [{ kind: 'text', text: 'Second run' }] }
        }
      })
    })
    expect(submitAfterRestart.status).toBe(429)
  })

  it('handles tasks/resubscribe with spec-clean status-update and artifact-update SSE frames', async () => {
    const rawToken = 'test-a2a-resubscribe-token-alpha-02'
    const otherToken = 'test-a2a-resubscribe-token-beta-03'
    const vault = makeVault({ 'tok-1': rawToken, 'tok-2': otherToken })
    const runWithArtifact: PelagoPipelineRun = {
      ...makeRun('run-resub-1'),
      artifactIds: ['art_a2a_1']
    }
    const serverConfig: PelagoA2aServerConfig = {
      enabled: true,
      bindHost: '127.0.0.1',
      port: 0,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'Test Co',
      companyDescription: 'Test',
      exposedPipelineIds: ['a2a-readonly-brief'],
      tokens: [
        {
          tokenId: 'tok-1',
          label: 'Owner',
          tokenTail: '••••02',
          allowedSkillIds: ['a2a-readonly-brief'],
          maxRequestsPerHour: 20,
          maxCostUsdPerRun: 1,
          enabled: true,
          createdAt: 1,
          lastUsedAt: null
        },
        {
          tokenId: 'tok-2',
          label: 'Other',
          tokenTail: '••••03',
          allowedSkillIds: ['a2a-readonly-brief'],
          maxRequestsPerHour: 20,
          maxCostUsdPerRun: 1,
          enabled: true,
          createdAt: 1,
          lastUsedAt: null
        }
      ]
    }
    const server = new PelagoA2aHttpServer({
      getConfig: async () => serverConfig,
      listDefinitions: async () => [],
      startExternalPipelineRun: async () => runWithArtifact,
      waitForRun: async () => runWithArtifact,
      getRun: async (id) => (id === 'run-resub-1' ? runWithArtifact : null),
      cancelRun: async () => runWithArtifact,
      getArtifacts: async () => [
        {
          artifactId: 'art_a2a_1',
          schemaVersion: 1,
          title: 'Verified Summary',
          description: 'Audited summary',
          producerKind: 'pipeline_step',
          producerBotId: 'bot-1',
          sessionId: null,
          taskId: 's1',
          contextId: 'run-resub-1',
          worktreeId: null,
          sources: [],
          parts: [{ kind: 'text', text: 'Grounded KPI: 18.5%' }],
          spans: [],
          verification: {
            totalClaims: 1,
            groundedCount: 1,
            exactCount: 1,
            fuzzyCount: 0,
            ungroundedCount: 0,
            groundingRate: 1,
            schemaValid: true,
            verdict: 'verified',
            ungroundedTexts: []
          },
          modelUsed: null,
          createdAt: 1,
          updatedAt: 1,
          expiresAt: null
        }
      ],
      listTrajectory: async () => [],
      collectSecrets: async () => [],
      vault,
      appVersion: '0.1.19'
    })
    closers.push(() => server.stop())
    await server.applyConfig(serverConfig)

    // Cross-token IDOR on tasks/resubscribe must return 404
    const idorRes = await fetch(server.getStatus().endpointUrl!, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'resub-idor',
        method: 'tasks/resubscribe',
        params: { id: 'run-resub-1' }
      })
    })
    expect(idorRes.status).toBe(404)

    // Valid tasks/resubscribe emits artifact-update then spec-clean status-update (no duplicate id/history/artifacts)
    const resubRes = await fetch(server.getStatus().endpointUrl!, {
      method: 'POST',
      headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'resub-ok',
        method: 'tasks/resubscribe',
        params: { id: 'run-resub-1' }
      })
    })
    expect(resubRes.status).toBe(200)
    const text = await resubRes.text()
    const frames = text
      .split('\n\n')
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith('data: '))
      .map((chunk) => JSON.parse(chunk.slice(6)) as { result: Record<string, unknown> })

    expect(frames).toHaveLength(2)
    expect(frames[0]?.result.kind).toBe('artifact-update')
    expect(frames[0]?.result.taskId).toBe('run-resub-1')
    expect(frames[0]?.result.lastChunk).toBe(true)
    expect(frames[0]?.result.artifact).toMatchObject({ artifactId: 'art_a2a_1' })

    expect(frames[1]?.result.kind).toBe('status-update')
    expect(frames[1]?.result.taskId).toBe('run-resub-1')
    expect(frames[1]?.result.final).toBe(true)
    expect(Object.hasOwn(frames[1]!.result, 'id')).toBe(false)
    expect(Object.hasOwn(frames[1]!.result, 'history')).toBe(false)
    expect(Object.hasOwn(frames[1]!.result, 'artifacts')).toBe(false)
  })
})
