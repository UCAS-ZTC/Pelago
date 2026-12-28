// Regression tests for v0.1.20 A2A fixes: read/write rate-limit split, SSE-first client + fallback, proxy, LAN Host, atomic port rollback & result formatting.
import { createServer, request as httpRequest } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoA2aServerConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { getMainHttpClient, setMainHttpClient } from '../network/http-client'
import { probePelagoA2aPeerCard, sendPelagoA2aPeerTask } from './pelago-a2a-client'
import { createPelagoA2aConfigStore } from './pelago-a2a-config-store'
import { detectActiveLanIpv4, parseSafeHttpHostHeader } from './pelago-a2a-network'
import { PelagoA2aRuntimeService } from './pelago-a2a-runtime-service'
import { PelagoA2aHttpServer } from './pelago-a2a-server'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

const tempDirs: string[] = []
const closers: (() => Promise<void> | void)[] = []
const originalHttpClient = getMainHttpClient()

afterEach(async () => {
  setMainHttpClient(originalHttpClient)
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

function makeDef(pipelineId: string): PelagoPipelineDefinition {
  return {
    pipelineId,
    name: 'Brief',
    description: 'Safe',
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
          title: 'Step',
          botTarget: '$chief',
          executionMode: 'direct_http',
          promptTemplate: '{{input.text}}'
        }
      ]
    },
    schedule: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeRun(runId: string, status: PelagoPipelineRun['status'] = 'completed'): PelagoPipelineRun {
  return {
    runId,
    pipelineId: 'skill-1',
    pipelineName: 'Brief',
    pipelineVersion: 1,
    status,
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
    input: { text: 'hello' },
    state: {},
    cursor: { completedNodeIds: ['s1'], loopIterations: {}, a2aCallerTokenId: 'tok-1', totalStepExecutions: 1 },
    output: { summary: 'All done' },
    errorMessage: null,
    totalCostUsd: 0.01,
    artifactIds: [],
    startedAt: 1,
    updatedAt: 2,
    settledAt: status === 'completed' ? 2 : null,
    createdAt: 1
  }
}

describe('v0.1.20 A2A rate-limit separation, SSE client, LAN Host, proxy & atomic port rollback', () => {
  it('separates submission quota from read/cancel polling and avoids disk writes on tasks/get', async () => {
    const rawToken = 'test-a2a-placeholder-split-quota-01'
    const saveSpy = vi.fn(async () => undefined)
    const cfg: PelagoA2aServerConfig = {
      enabled: true,
      bindHost: '127.0.0.1',
      port: 0,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'Test Co',
      companyDescription: 'Test',
      exposedPipelineIds: ['skill-1'],
      tokens: [
        {
          tokenId: 'tok-1',
          label: 'Tight',
          tokenTail: '••••01',
          allowedSkillIds: ['skill-1'],
          maxRequestsPerHour: 1,
          maxCostUsdPerRun: 1,
          enabled: true,
          createdAt: 1,
          lastUsedAt: null
        }
      ]
    }
    const server = new PelagoA2aHttpServer({
      getConfig: async () => cfg,
      listDefinitions: async () => [makeDef('skill-1')],
      startExternalPipelineRun: async () => makeRun('run-1', 'working'),
      waitForRun: async () => makeRun('run-1', 'completed'),
      getRun: async () => makeRun('run-1', 'working'),
      cancelRun: async () => makeRun('run-1', 'canceled'),
      getArtifacts: async () => [],
      collectSecrets: async () => [],
      rateLimitStore: { load: async () => ({}), save: saveSpy },
      vault: makeVault({ 'tok-1': rawToken }),
      appVersion: '0.1.20'
    })
    closers.push(() => server.stop())
    await server.applyConfig(cfg)
    const endpoint = server.getStatus().endpointUrl!

    // 1 submission succeeds and persists once
    const sendRes = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 's1',
        method: 'message/send',
        params: {
          metadata: { skillId: 'skill-1' },
          configuration: { blocking: false },
          message: { role: 'user', parts: [{ kind: 'text', text: 'go' }] }
        }
      })
    })
    expect(sendRes.status).toBe(200)
    expect(saveSpy).toHaveBeenCalledTimes(1)

    // 10 consecutive tasks/get polls + tasks/cancel all succeed without 429 or extra disk writes!
    for (let i = 0; i < 10; i += 1) {
      const pollRes = await fetch(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: `g-${i}`, method: 'tasks/get', params: { id: 'run-1' } })
      })
      expect(pollRes.status).toBe(200)
    }
    const cancelRes = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'c-1', method: 'tasks/cancel', params: { id: 'run-1' } })
    })
    expect(cancelRes.status).toBe(200)
    expect(saveSpy).toHaveBeenCalledTimes(1)
  })

  it('prefers SSE message/stream on client and falls back cleanly to message/send + tasks/get when unsupported', async () => {
    const methodsSeen: string[] = []
    let pollCount = 0
    const nonStreamingServer = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) {
        chunks.push(Buffer.from(c))
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: string; method: string }
      methodsSeen.push(body.method)
      res.writeHead(200, { 'content-type': 'application/json' })
      if (body.method === 'message/stream') {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } }))
        return
      }
      if (body.method === 'message/send') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { id: 'task-fallback-1', contextId: 'ctx-1', status: { state: 'working', timestamp: '2026-01-01T00:00:00Z' } }
          })
        )
        return
      }
      pollCount += 1
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            id: 'task-fallback-1',
            contextId: 'ctx-1',
            status: {
              state: 'completed',
              timestamp: '2026-01-01T00:00:01Z',
              message: { role: 'agent', parts: [{ kind: 'text', text: 'Fallback OK' }] }
            }
          }
        })
      )
    })
    await new Promise<void>((r) => nonStreamingServer.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => nonStreamingServer.close(() => r())))
    const port = (nonStreamingServer.address() as { port: number }).port

    const task = await sendPelagoA2aPeerTask({
      endpointUrl: `http://127.0.0.1:${port}/a2a`,
      allowPrivateNetwork: true,
      text: 'Test fallback'
    })
    expect(methodsSeen).toEqual(['message/stream', 'message/send', 'tasks/get'])
    expect(pollCount).toBe(1)
    expect(task.status.state).toBe('completed')
    expect(task.status.message?.parts[0]).toEqual({ kind: 'text', text: 'Fallback OK' })
  })

  it('uses Electron proxySession when system proxy is active for public A2A peers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          name: 'Remote Proxy Team',
          url: 'https://partner.example.com/a2a',
          capabilities: { streaming: true },
          skills: [{ id: 's1', name: 'Skill 1', description: 'Desc' }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    )
    const resolveProxy = vi.fn().mockResolvedValue('PROXY 127.0.0.1:7890')
    setMainHttpClient({
      fetch: fetchMock,
      proxySession: () => ({ resolveProxy }) as never
    })

    const card = await probePelagoA2aPeerCard({
      cardUrl: 'https://partner.example.com/.well-known/agent-card.json',
      allowPrivateNetwork: false
    })
    expect(resolveProxy).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(card.name).toBe('Remote Proxy Team')
  })

  it('respects valid Host header on 0.0.0.0 Agent Card requests and rejects hostile Host headers', async () => {
    expect(parseSafeHttpHostHeader('192.168.1.42:18790')).toBe('192.168.1.42:18790')
    expect(parseSafeHttpHostHeader('0.0.0.0:18790')).toBeNull()
    expect(parseSafeHttpHostHeader('evil.com/path')).toBeNull()

    const cfg: PelagoA2aServerConfig = {
      enabled: true,
      bindHost: '0.0.0.0',
      port: 0,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'LAN Team',
      companyDescription: 'LAN',
      exposedPipelineIds: [],
      tokens: []
    }
    const server = new PelagoA2aHttpServer({
      getConfig: async () => cfg,
      listDefinitions: async () => [],
      startExternalPipelineRun: async () => makeRun('r1'),
      waitForRun: async () => makeRun('r1'),
      getRun: async () => makeRun('r1'),
      cancelRun: async () => makeRun('r1'),
      getArtifacts: async () => [],
      collectSecrets: async () => [],
      vault: makeVault({}),
      appVersion: '0.1.20'
    })
    closers.push(() => server.stop())
    await server.applyConfig(cfg)
    const boundPort = server.getStatus().listeningPort!

    const fetchWithRawHost = (hostHeader: string): Promise<{ status: number; body: string }> =>
      new Promise((resolve, reject) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port: boundPort,
            path: '/.well-known/agent-card.json',
            method: 'GET',
            headers: { host: hostHeader }
          },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c: Buffer) => chunks.push(c))
            res.on('end', () =>
              resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
            )
          }
        )
        req.on('error', reject)
        req.end()
      })

    const validLanHost = `${detectActiveLanIpv4() ?? '127.0.0.1'}:${boundPort}`
    const res = await fetchWithRawHost(validLanHost)
    expect(res.status).toBe(200)
    const card = JSON.parse(res.body) as { url: string }
    expect(card.url).toBe(`http://${validLanHost}/a2a`)

    // Unallowlisted / hostile Host headers MUST be rejected with HTTP 421 Misdirected Request (R2-24).
    const unallowed = await fetchWithRawHost(`192.0.2.99:${boundPort}`)
    expect(unallowed.status).toBe(421)

    const hostile = await fetchWithRawHost('evil.example/inject')
    expect(hostile.status).toBe(421)
  })

  it('rolls back config and keeps existing A2A server online when switching to an occupied port (EADDRINUSE)', async () => {
    const blocker = createServer((_req, res) => res.end('busy'))
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => blocker.close(() => r())))
    const busyPort = (blocker.address() as { port: number }).port

    const dir = mkdtempSync(join(tmpdir(), 'pelago-a2a-port-rollback-'))
    tempDirs.push(dir)
    const configStore = createPelagoA2aConfigStore(join(dir, 'a2a.json'))
    const fakeRuntime = {
      pelagoPipelines: {
        listDefinitions: async () => [],
        getRun: async () => null,
        listTrajectory: async () => [],
        engine: { startRun: async () => makeRun('r1'), waitForRun: async () => null, cancelRun: async () => null }
      },
      pelagoArtifacts: { get: async () => null }
    }
    const svc = new PelagoA2aRuntimeService({
      runtime: () => fakeRuntime as never,
      notifyChanged: () => undefined,
      configStore,
      vault: makeVault({})
    })
    closers.push(() => svc.dispose())

    const started = await svc.configureServer({ enabled: true, bindHost: '127.0.0.1', port: 0 })
    expect(started.server.listening).toBe(true)
    const originalPort = started.server.listeningPort!

    // Attempt to switch to the occupied port -> must throw EADDRINUSE, roll back config, and keep original port serving!
    await expect(svc.configureServer({ port: busyPort })).rejects.toMatchObject({
      code: 'EADDRINUSE'
    })
    const after = await svc.getSnapshot()
    expect(after.server.listening).toBe(true)
    expect(after.server.listeningPort).toBe(originalPort)
    expect(after.server.port).toBe(0)
    const liveCheck = await fetch(`http://127.0.0.1:${originalPort}/.well-known/agent-card.json`)
    expect(liveCheck.status).toBe(200)
  })
})
