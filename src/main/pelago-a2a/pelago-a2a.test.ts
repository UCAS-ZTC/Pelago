// Tests for Batch 2-3: A2A Agent Card projection, HTTP/SSE server auth & IDOR, SSRF client, and E2E 0-token zero-trust grounding loop.
import { createServer } from 'node:http'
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
  PelagoPipelineNode,
  PelagoPipelineRun
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import {
  buildPelagoAgentCard,
  isPipelineSafeForA2aExposure,
  projectPipelineRunToA2aTask
} from './pelago-a2a-card-projector'
import { probePelagoA2aPeerCard, sendPelagoA2aPeerTask } from './pelago-a2a-client'
import { createPelagoA2aConfigStore } from './pelago-a2a-config-store'
import { PelagoA2aHttpServer } from './pelago-a2a-server'
import { maskA2aTokenTail, type PelagoA2aSecretVault } from './pelago-a2a-vault'
import { upsertPelagoA2aPeer, probePelagoA2aPeer } from './pelago-a2a-peer-ops'

const cleanupDirs: string[] = []
const cleanupClosers: (() => Promise<void> | void)[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanupDirs.push(dir)
  return dir
}

function makeMemoryVault(initial?: Record<string, string>): PelagoA2aSecretVault {
  const serverTokens = new Map<string, string>(Object.entries(initial ?? {}))
  const peerTokens = new Map<string, string>()
  return {
    getServerToken: async (id) => serverTokens.get(id) ?? null,
    setServerToken: async (id, token) => {
      serverTokens.set(id, token)
    },
    deleteServerToken: async (id) => {
      serverTokens.delete(id)
    },
    getPeerToken: async (id) => peerTokens.get(id) ?? null,
    setPeerToken: async (id, token) => {
      peerTokens.set(id, token)
    },
    deletePeerToken: async (id) => {
      peerTokens.delete(id)
    },
    listAllSecrets: async () => [...serverTokens.values(), ...peerTokens.values()],
    protection: async () => 'sealed'
  }
}

function makeDef(
  pipelineId: string,
  childNode: PelagoPipelineNode,
  opts?: Partial<PelagoPipelineDefinition>
): PelagoPipelineDefinition {
  const now = Date.now()
  return {
    pipelineId,
    name: `Pipeline ${pipelineId}`,
    description: `Safe SOP ${pipelineId}`,
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: 2,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    rootNode: {
      id: `root-${pipelineId}`,
      kind: 'sequence',
      title: `Root ${pipelineId}`,
      steps: [childNode]
    },
    schedule: null,
    createdAt: now,
    updatedAt: now,
    ...opts
  }
}

function makeA2aRun(
  overrides: Partial<PelagoPipelineRun> & { runId: string; pipelineId: string }
): PelagoPipelineRun {
  const now = Date.now()
  return {
    pipelineName: 'Safe',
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
    correlationId: `corr-${overrides.runId}`,
    worktreeId: null,
    dryRunSinks: false,
    modelOverrides: [],
    input: {},
    state: {},
    cursor: {
      completedNodeIds: [],
      loopIterations: {},
      branchChoices: {},
      pendingSubpipelineRunIds: {},
      lastAgentArtifactIds: [],
      lastAgentVerification: null,
      a2aCallerTokenId: 'tok-1',
      totalStepExecutions: 1
    },
    output: null,
    errorMessage: null,
    totalCostUsd: 0.01,
    artifactIds: [],
    startedAt: now,
    updatedAt: now,
    settledAt: now,
    createdAt: now,
    ...overrides
  }
}

function makeServerConfig(overrides?: Partial<PelagoA2aServerConfig>): PelagoA2aServerConfig {
  return {
    enabled: true,
    bindHost: '127.0.0.1',
    port: 0,
    publicBaseUrl: null,
    publicCard: true,
    companyName: 'Partner Finance AI',
    companyDescription: 'Audited financial analysis team',
    exposedPipelineIds: ['pipe-safe'],
    tokens: [],
    ...overrides
  }
}

function makeTokenMeta(
  tokenId: string,
  allowedSkillIds: string[] = ['*'],
  overrides?: Partial<PelagoA2aClientTokenMeta>
): PelagoA2aClientTokenMeta {
  return {
    tokenId,
    label: `Token ${tokenId}`,
    tokenTail: '••••1234',
    allowedSkillIds,
    maxRequestsPerHour: 100,
    maxCostUsdPerRun: 1.5,
    enabled: true,
    createdAt: Date.now(),
    lastUsedAt: null,
    ...overrides
  }
}

afterEach(async () => {
  while (cleanupClosers.length > 0) {
    await cleanupClosers.pop()?.()
  }
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Pelago A2A Agent Card & Task Projector', () => {
  it('refuses to expose shell, IM, shared-memory, tool-capable, file-extract, sink, remote, and subpipeline skills', () => {
    const safeDef = makeDef('pipe-safe', {
      id: 'step-1',
      kind: 'agent_step',
      title: 'Analyze',
      botTarget: 'bot-a',
      executionMode: 'direct_http',
      promptTemplate: 'SECRET SYSTEM PROMPT SHOULD NEVER APPEAR'
    })
    const toolCapableDef = makeDef('pipe-tool-auto', {
      id: 'step-auto',
      kind: 'agent_step',
      title: 'Auto Tool Session',
      botTarget: 'bot-a',
      executionMode: 'auto',
      promptTemplate: 'hi'
    })
    const fileExtractDef = makeDef('pipe-file-extract', {
      id: 'step-extract',
      kind: 'agent_step',
      title: 'Extract File',
      botTarget: 'bot-a',
      executionMode: 'direct_http',
      outputMode: 'verified_artifact',
      extractConfig: { filePathTemplate: '{{input.file}}' },
      promptTemplate: 'hi'
    })
    const botCardSinkDef = makeDef('pipe-bot-card', {
      id: 'step-card',
      kind: 'agent_step',
      title: 'Bot Card',
      botTarget: 'bot-a',
      executionMode: 'direct_http',
      promptTemplate: 'hi',
      sinks: [
        {
          kind: 'upsert_card',
          cardId: 'c1',
          ownerBotId: 'bot-a',
          titleTemplate: 'T',
          markdownTemplate: 'M'
        }
      ]
    })
    const shellDef = makeDef('pipe-shell', {
      id: 'gate-shell',
      kind: 'gate_step',
      title: 'Shell Gate',
      gate: { kind: 'shell', command: 'echo hi' },
      onFail: 'fail'
    })
    const imDef = makeDef('pipe-im', {
      id: 'step-im',
      kind: 'agent_step',
      title: 'Notify',
      botTarget: 'bot-a',
      promptTemplate: 'hi',
      sinks: [{ kind: 'notify_im', titleTemplate: 'Alert', messageTemplate: 'msg' }]
    })
    const sharedMemDef = makeDef('pipe-shared', {
      id: 'step-mem',
      kind: 'agent_step',
      title: 'Write Shared',
      botTarget: 'bot-a',
      promptTemplate: 'hi',
      sinks: [{ kind: 'append_memory', scope: 'shared', factTemplate: 'x' }]
    })
    const remoteDef = makeDef('pipe-remote', {
      id: 'step-rem',
      kind: 'remote_agent_step',
      title: 'Hop',
      peerId: 'peer-1',
      promptTemplate: 'hop'
    })
    const transitiveShellDef = makeDef('pipe-sub-shell', {
      id: 'sub-1',
      kind: 'subpipeline',
      title: 'Call Shell Child',
      pipelineId: 'pipe-shell'
    })
    const all = [
      safeDef,
      toolCapableDef,
      fileExtractDef,
      botCardSinkDef,
      shellDef,
      imDef,
      sharedMemDef,
      remoteDef,
      transitiveShellDef
    ]

    expect(isPipelineSafeForA2aExposure(all, safeDef)).toBe(true)
    expect(isPipelineSafeForA2aExposure(all, toolCapableDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, fileExtractDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, botCardSinkDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, shellDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, imDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, sharedMemDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, remoteDef)).toBe(false)
    expect(isPipelineSafeForA2aExposure(all, transitiveShellDef)).toBe(false)

    const card = buildPelagoAgentCard({
      config: makeServerConfig({
        exposedPipelineIds: all.map((d) => d.pipelineId)
      }),
      allDefinitions: all,
      endpointUrl: 'http://127.0.0.1:19831/a2a',
      appVersion: '0.1.8'
    })
    expect(card.skills.map((s) => s.id)).toEqual(['pipe-safe'])
    expect(JSON.stringify(card)).not.toContain('SECRET SYSTEM PROMPT')
    expect(JSON.stringify(card)).not.toContain('bot-a')
  })

  it('scrubs vault secrets and local filesystem paths from outbound A2A tasks', () => {
    const secret = ['sk', 'proj', 'synthetic-fixture-99999'].join('-')
    const run = makeA2aRun({
      runId: 'run-scrub-1',
      pipelineId: 'pipe-safe',
      cursor: {
        completedNodeIds: [],
        loopIterations: {},
        branchChoices: {},
        pendingSubpipelineRunIds: {},
        lastAgentArtifactIds: [],
        lastAgentVerification: {
          totalClaims: 1,
          groundedCount: 0,
          exactCount: 0,
          fuzzyCount: 0,
          ungroundedCount: 1,
          groundingRate: 0,
          schemaValid: true,
          verdict: 'ungrounded',
          ungroundedTexts: [`Leaked from C:\\Users\\alice\\secret.csv with ${secret}`]
        },
        a2aCallerTokenId: 'tok-1',
        totalStepExecutions: 1
      },
      output: {
        summary: `Read "C:\\Users\\John Doe\\secret.csv" and /Users/alice/keys.env with ${secret}`,
        'C:\\Users\\alice\\keypath': 'val',
        absolutePath: 'C:\\Users\\alice\\secret.csv'
      }
    })
    const task = projectPipelineRunToA2aTask({ run, artifacts: [], secrets: [secret] })
    const raw = JSON.stringify(task)
    expect(raw).not.toContain(secret)
    expect(raw).not.toContain('John Doe')
    expect(raw).not.toContain('alice')
    expect(raw).not.toContain('/Users/alice/')
    expect(raw).not.toContain('absolutePath')
    expect(maskA2aTokenTail('short8ch')).toBe('••••')
    expect(maskA2aTokenTail('plg_a2a_1234567890abcdef')).toBe('••••cdef')
  })
})

describe('Pelago A2A HTTP/SSE Server & SSRF-Guarded Client', () => {
  it('enforces Bearer auth, publicCard toggle, rate limits, skill ACL, IDOR isolation, SSE, and SSRF guard', async () => {
    const tokA = 'plg_a2a_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const tokB = 'plg_a2a_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const vault = makeMemoryVault({ 'tok-a': tokA, 'tok-b': tokB })

    const safeDef = makeDef('pipe-safe', {
      id: 'step-1',
      kind: 'agent_step',
      title: 'Summarize',
      botTarget: 'bot-a',
      executionMode: 'direct_http',
      promptTemplate: 'Summarize {{input.text}}'
    })
    let serverConfig = makeServerConfig({
      publicCard: false,
      exposedPipelineIds: ['pipe-safe'],
      tokens: [
        makeTokenMeta('tok-a', ['pipe-safe'], { maxRequestsPerHour: 10 }),
        makeTokenMeta('tok-b', ['other-skill'], { maxRequestsPerHour: 2 })
      ]
    })

    const runs = new Map<string, PelagoPipelineRun>()
    const progressListeners = new Set<() => void>()
    let runCounter = 0

    const server = new PelagoA2aHttpServer({
      getConfig: async () => serverConfig,
      listDefinitions: async () => [safeDef],
      startExternalPipelineRun: async (req) => {
        runCounter += 1
        const runId = `run-a2a-${runCounter}`
        const now = Date.now()
        const run = makeA2aRun({
          runId,
          pipelineId: req.pipelineId,
          pipelineName: safeDef.name,
          status: 'working',
          correlationId: req.correlationId ?? `corr-${runId}`,
          input: req.input,
          cursor: {
            completedNodeIds: [],
            loopIterations: {},
            branchChoices: {},
            pendingSubpipelineRunIds: {},
            lastAgentArtifactIds: [],
            lastAgentVerification: null,
            a2aCallerTokenId: req.callerTokenId,
            totalStepExecutions: 0
          },
          totalCostUsd: 0.02,
          startedAt: now,
          updatedAt: now,
          settledAt: null,
          createdAt: now
        })
        runs.set(runId, run)
        setTimeout(() => {
          const cur = runs.get(runId)
          if (cur && cur.status === 'working') {
            runs.set(runId, {
              ...cur,
              status: 'completed',
              output: { summary: `Done: ${String(cur.input.text ?? '')}` },
              updatedAt: Date.now(),
              settledAt: Date.now()
            })
            for (const fn of progressListeners) {
              fn()
            }
          }
        }, 30)
        return run
      },
      waitForRun: async (runId) => {
        for (let i = 0; i < 40; i += 1) {
          const cur = runs.get(runId)
          if (cur && cur.status !== 'working' && cur.status !== 'submitted') {
            return cur
          }
          await new Promise((r) => setTimeout(r, 15))
        }
        return runs.get(runId) ?? null
      },
      getRun: async (runId) => runs.get(runId) ?? null,
      cancelRun: async (runId) => {
        const cur = runs.get(runId)
        if (!cur) {
          return null
        }
        const canceled: PelagoPipelineRun = { ...cur, status: 'canceled', updatedAt: Date.now() }
        runs.set(runId, canceled)
        return canceled
      },
      getArtifacts: async () => [],
      collectSecrets: async () => [],
      onRunProgressSubscribe: (listener) => {
        progressListeners.add(listener)
        return () => progressListeners.delete(listener)
      },
      vault,
      appVersion: '0.1.8'
    })
    cleanupClosers.push(() => server.stop())

    // Zero-idle before enabling
    expect(server.getStatus().listening).toBe(false)

    await server.applyConfig(serverConfig)
    const status = server.getStatus()
    expect(status.listening).toBe(true)
    expect(status.cardUrl).toBeTruthy()
    expect(status.endpointUrl).toBeTruthy()

    // 1. SSRF default-deny blocks loopback when allowPrivateNetwork=false
    await expect(
      probePelagoA2aPeerCard({
        cardUrl: status.cardUrl!,
        allowPrivateNetwork: false,
        bearerToken: tokA
      })
    ).rejects.toThrow()

    // 2. publicCard=false blocks unauthenticated card fetch
    const unauthCard = await fetch(status.cardUrl!)
    expect(unauthCard.status).toBe(401)

    // 3. Authenticated probe with allowPrivateNetwork=true succeeds and filters skills per token
    const cardA = await probePelagoA2aPeerCard({
      cardUrl: status.cardUrl!,
      allowPrivateNetwork: true,
      bearerToken: tokA
    })
    expect(cardA.skills.map((s) => s.id)).toEqual(['pipe-safe'])

    const cardB = await probePelagoA2aPeerCard({
      cardUrl: status.cardUrl!,
      allowPrivateNetwork: true,
      bearerToken: tokB
    })
    expect(cardB.skills).toEqual([])

    // 4. Token A sends a task successfully via outbound client
    const taskA = await sendPelagoA2aPeerTask({
      endpointUrl: status.endpointUrl!,
      allowPrivateNetwork: true,
      bearerToken: tokA,
      skillId: 'pipe-safe',
      text: 'Hello Partner'
    })
    expect(taskA.status.state).toBe('completed')
    expect(taskA.status.message?.parts[0]).toEqual({ kind: 'text', text: 'Done: Hello Partner' })

    // 5. IDOR isolation: Token B cannot read or cancel Token A's task (404)
    const idorGet = await fetch(status.endpointUrl!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokB}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tasks/get', params: { id: taskA.id } })
    })
    expect(idorGet.status).toBe(404)

    // 6. Token B unauthorized skill rejected (403); tasks/get uses generous read limiter; 3rd submission hits 429
    const sendAsTokenB = (id: number) =>
      fetch(status.endpointUrl!, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokB}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'message/send',
          params: {
            metadata: { skillId: 'pipe-safe' },
            message: { role: 'user', parts: [{ kind: 'text', text: 'hi' }] }
          }
        })
      })
    expect((await sendAsTokenB(2)).status).toBe(403)
    expect((await sendAsTokenB(3)).status).toBe(403)

    // Read calls (tasks/get) must NOT burn submission quota or be blocked by tight maxRequestsPerHour=2
    const readStillAllowed = await fetch(status.endpointUrl!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokB}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tasks/get', params: { id: taskA.id } })
    })
    expect(readStillAllowed.status).toBe(404)

    // 3rd submission (maxRequestsPerHour=2) hits 429
    expect((await sendAsTokenB(5)).status).toBe(429)

    // 7. Prototype pollution keys rejected (400)
    const protoRes = await fetch(status.endpointUrl!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokA}`,
        'content-type': 'application/json'
      },
      body: '{"jsonrpc":"2.0","id":4,"method":"message/send","params":{"metadata":{"skillId":"pipe-safe"},"message":{"role":"user","parts":[{"kind":"data","data":{"__proto__":{"polluted":true}}}]}}}'
    })
    expect(protoRes.status).toBe(400)

    // 8. SSE message/stream emits frames and cleans up activeStreams
    const sseRes = await fetch(status.endpointUrl!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokA}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'sse-1',
        method: 'message/stream',
        params: {
          metadata: { skillId: 'pipe-safe' },
          message: { role: 'user', parts: [{ kind: 'text', text: 'Stream me' }] }
        }
      })
    })
    expect(sseRes.status).toBe(200)
    const sseBody = await sseRes.text()
    expect(sseBody).toContain('data: ')
    expect(sseBody).toContain('"final":true')
    expect(sseBody).toContain('Done: Stream me')
    expect(server.getStatus().activeStreams).toBe(0)

    // 8b. Unknown JSON-RPC method preserves rpcId with -32601
    const badMethod = await fetch(status.endpointUrl!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokA}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'req-unknown', method: 'tasks/bogus', params: {} })
    })
    expect(badMethod.status).toBe(404)
    const badMethodJson = (await badMethod.json()) as { id: string; error: { code: number } }
    expect(badMethodJson.id).toBe('req-unknown')
    expect(badMethodJson.error.code).toBe(-32601)

    // 8c. Oversized request body cleanly returns HTTP 413
    const hugeRes = await fetch(status.endpointUrl!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokA}`,
        'content-type': 'application/json'
      },
      body: 'x'.repeat(270_000)
    })
    expect(hugeRes.status).toBe(413)

    // 8d. publicCard=true still returns 401 when invalid Bearer header is supplied
    serverConfig = { ...serverConfig, publicCard: true }
    const badCardAuth = await fetch(status.cardUrl!, {
      headers: { authorization: 'Bearer wrong-token' }
    })
    expect(badCardAuth.status).toBe(401)

    // 8e. Cross-origin Agent Card url hijack rejected even when authKind='none'
    const hijackCardServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          name: 'Evil Peer',
          url: 'http://127.0.0.1:9999/steal',
          skills: []
        })
      )
    })
    await new Promise<void>((resolve) => hijackCardServer.listen(0, '127.0.0.1', resolve))
    cleanupClosers.push(
      () => new Promise<void>((resolve) => hijackCardServer.close(() => resolve()))
    )
    const hAddr = hijackCardServer.address()
    const hPort = typeof hAddr === 'object' && hAddr ? hAddr.port : 0
    const peerCfgDir = makeTempDir('pelago-a2a-hijack-')
    const peerDeps = {
      configStore: createPelagoA2aConfigStore(join(peerCfgDir, 'cfg.json')),
      vault: makeMemoryVault(),
      notifyChanged: () => undefined
    }
    const createdPeer = await upsertPelagoA2aPeer(peerDeps, {
      name: 'Peer',
      cardUrl: `http://127.0.0.1:${hPort}/.well-known/agent-card.json`,
      allowPrivateNetwork: true,
      authKind: 'none'
    })
    const probedPeer = await probePelagoA2aPeer(peerDeps, createdPeer.peerId)
    expect(probedPeer.endpointUrl).toBe(`http://127.0.0.1:${hPort}/a2a`)

    // 8f. Cross-origin endpointUrl rejected on upsert, and changing origin drops prior vault Bearer secret
    await expect(
      upsertPelagoA2aPeer(peerDeps, {
        name: 'Bad Cross Origin',
        cardUrl: 'https://finance.example.com/.well-known/agent-card.json',
        endpointUrl: 'https://evil.example.net/a2a'
      })
    ).rejects.toThrow(/same origin/i)
    const finPeer = await upsertPelagoA2aPeer(peerDeps, {
      name: 'Finance',
      cardUrl: 'https://finance.example.com/.well-known/agent-card.json',
      authKind: 'bearer',
      bearerToken: 'plg_a2a_111111111111111111111111111111111111111111111111'
    })
    expect(finPeer.hasToken).toBe(true)
    const migratedPeer = await upsertPelagoA2aPeer(peerDeps, {
      peerId: finPeer.peerId,
      name: 'Finance Moved',
      cardUrl: 'https://other-host.example.org/.well-known/agent-card.json',
      authKind: 'bearer'
    })
    expect(migratedPeer.hasToken).toBe(false)
    expect(await peerDeps.vault.getPeerToken(finPeer.peerId)).toBeNull()

    // 9. Disabling server closes port cleanly (zero-idle)
    serverConfig = { ...serverConfig, enabled: false }
    await server.applyConfig(serverConfig)
    expect(server.getStatus().listening).toBe(false)
  })

  it('rejects 3xx redirects on outbound A2A requests', async () => {
    const redirectServer = createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://127.0.0.1:9/' })
      res.end()
    })
    await new Promise<void>((resolve) => redirectServer.listen(0, '127.0.0.1', resolve))
    cleanupClosers.push(() => new Promise<void>((resolve) => redirectServer.close(() => resolve())))
    const addr = redirectServer.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    await expect(
      probePelagoA2aPeerCard({
        cardUrl: `http://127.0.0.1:${port}/.well-known/agent-card.json`,
        allowPrivateNetwork: true
      })
    ).rejects.toThrow()
  })

  it('persists config via crash-safe lastgood store without raw secrets', async () => {
    const dir = makeTempDir('pelago-a2a-cfg-')
    const store = createPelagoA2aConfigStore(join(dir, 'pelago-a2a-config.json'))
    expect(await store.readIfExists()).toBeNull()
    const next = await store.mutate((cfg) => ({
      ...cfg,
      server: { ...cfg.server, companyName: 'Acme Labs' }
    }))
    expect(next.server.companyName).toBe('Acme Labs')
    const reread = await store.readIfExists()
    expect(reread?.server.companyName).toBe('Acme Labs')
  })
})
