// E2E Dual-Instance A2A + Local 0-Token Zero-Trust Grounding Rework Loop tests.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoPipelineEngine } from '../bots/pelago-pipelines/pelago-pipeline-engine'
import { evaluatePipelineGate } from '../bots/pelago-pipelines/pelago-pipeline-gates'
import { extractClaimsFromA2aTask } from '../bots/pelago-pipelines/pelago-pipeline-remote-driver'
import { inProcessPelagoPipelines } from '../bots/pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesStore } from '../bots/pelago-pipelines/pelago-pipelines-store'
import { verifyClaimsDeterministically } from '../pelago-grounding/pelago-grounded-artifact-builder'
import { sendPelagoA2aPeerTask } from './pelago-a2a-client'
import { PelagoA2aHttpServer } from './pelago-a2a-server'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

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

function makeServerConfig(overrides?: Partial<PelagoA2aServerConfig>): PelagoA2aServerConfig {
  return {
    enabled: true,
    bindHost: '127.0.0.1',
    port: 0,
    publicBaseUrl: null,
    publicCard: true,
    companyName: 'Partner Finance AI',
    companyDescription: 'Audited financial analysis team',
    exposedPipelineIds: ['skill-audit'],
    tokens: [],
    ...overrides
  }
}

function makeTokenMeta(tokenId: string, allowedSkillIds: string[]): PelagoA2aClientTokenMeta {
  return {
    tokenId,
    label: `Token ${tokenId}`,
    tokenTail: '••••1234',
    allowedSkillIds,
    maxRequestsPerHour: 100,
    maxCostUsdPerRun: 1.5,
    enabled: true,
    createdAt: Date.now(),
    lastUsedAt: null
  }
}

afterEach(async () => {
  while (cleanupClosers.length > 0) {
    await cleanupClosers.pop()?.()
  }
  while (cleanupDirs.length > 0) {
    rmSync(cleanupDirs.pop()!, { recursive: true, force: true })
  }
})

describe('E2E Dual-Instance A2A + Local 0-Token Zero-Trust Grounding Rework Loop', () => {
  it('catches remote hallucination at 0 tokens, loops with rework feedback, and passes on verified correction', async () => {
    const dir = makeTempDir('pelago-a2a-e2e-')
    const sourceFile = join(dir, 'q3-report.txt')
    const sourceText = 'Q3 financial summary: revenue growth was 18.5% with $2.4M ARR.'
    writeFileSync(sourceFile, sourceText, 'utf8')

    const partnerToken = 'plg_a2a_cccccccccccccccccccccccccccccccccccccccccccccccc'
    const partnerVault = makeMemoryVault({ 'tok-partner': partnerToken })
    const partnerDef = makeDef('skill-audit', {
      id: 'p-1',
      kind: 'agent_step',
      title: 'Audit Report',
      botTarget: 'partner-bot',
      executionMode: 'direct_http',
      promptTemplate: '{{input.text}}'
    })
    const partnerRuns = new Map<string, PelagoPipelineRun>()
    const receivedPrompts: string[] = []
    let attempt = 0

    const partnerServer = new PelagoA2aHttpServer({
      getConfig: async () =>
        makeServerConfig({
          exposedPipelineIds: ['skill-audit'],
          tokens: [makeTokenMeta('tok-partner', ['skill-audit'])]
        }),
      listDefinitions: async () => [partnerDef],
      startExternalPipelineRun: async (req) => {
        attempt += 1
        receivedPrompts.push(String(req.input.text ?? ''))
        const runId = `partner-run-${attempt}`
        const summary =
          attempt === 1
            ? 'Revenue growth was 81.5% with $2.4M ARR.'
            : 'Q3 financial summary: revenue growth was 18.5% with $2.4M ARR.'
        const claims =
          attempt === 1
            ? ['revenue growth was 81.5%', '$2.4M ARR']
            : ['revenue growth was 18.5%', '$2.4M ARR']
        const now = Date.now()
        const run: PelagoPipelineRun = {
          runId,
          pipelineId: 'skill-audit',
          pipelineName: 'Audit Report',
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
          correlationId: req.correlationId ?? runId,
          worktreeId: null,
          dryRunSinks: false,
          modelOverrides: [],
          input: req.input,
          state: {},
          cursor: {
            completedNodeIds: ['p-1'],
            loopIterations: {},
            a2aCallerTokenId: req.callerTokenId,
            totalStepExecutions: 1
          },
          output: { summary, claims },
          errorMessage: null,
          totalCostUsd: 0.01,
          artifactIds: [],
          startedAt: now,
          updatedAt: now,
          settledAt: now,
          createdAt: now
        }
        partnerRuns.set(runId, run)
        return run
      },
      waitForRun: async (runId) => partnerRuns.get(runId) ?? null,
      getRun: async (runId) => partnerRuns.get(runId) ?? null,
      cancelRun: async (runId) => partnerRuns.get(runId) ?? null,
      getArtifacts: async () => [],
      collectSecrets: async () => [],
      vault: partnerVault,
      appVersion: '0.1.8'
    })
    cleanupClosers.push(() => partnerServer.stop())
    await partnerServer.applyConfig(
      makeServerConfig({
        exposedPipelineIds: ['skill-audit'],
        tokens: [makeTokenMeta('tok-partner', ['skill-audit'])]
      })
    )
    const partnerEndpoint = partnerServer.getStatus().endpointUrl!

    const rawDbStore = PelagoPipelinesStore.open(':memory:')
    const dbStore = inProcessPelagoPipelines(() => rawDbStore)
    cleanupClosers.push(() => rawDbStore.dispose())
    const artifacts = new Map<string, PelagoVerifiedArtifact>()

    const localEngine = new PelagoPipelineEngine({
      store: () => dbStore,
      executeAgentStep: async () => {
        throw new Error('No local LLM tokens should be spent in this 0-token verification test!')
      },
      executeRemoteAgentStep: async (ctx, node, _stepExecId, prompt, renderedInput, sourcePath) => {
        if (!ctx.run.actsForOwner) {
          throw new Error('External runs cannot invoke remote_agent_step.')
        }
        const task = await sendPelagoA2aPeerTask({
          endpointUrl: partnerEndpoint,
          allowPrivateNetwork: true,
          bearerToken: partnerToken,
          skillId: node.skillId,
          text: prompt,
          data: renderedInput,
          timeoutMs: node.timeoutMs,
          signal: ctx.signal
        })
        const textPart = task.status.message?.parts.find((p) => p.kind === 'text')
        const dataPart = task.status.message?.parts.find((p) => p.kind === 'data')
        const summaryText = textPart?.kind === 'text' ? textPart.text : ''
        const data = dataPart?.kind === 'data' ? dataPart.data : {}
        const claims = extractClaimsFromA2aTask(data, summaryText)
        const verified = verifyClaimsDeterministically({
          title: `${node.title} · A2A`,
          producerKind: 'a2a_remote',
          producerBotId: null,
          taskId: task.id,
          contextId: ctx.run.correlationId,
          worktreeId: null,
          source: {
            kind: 'file',
            label: 'q3-report.txt',
            absolutePath: sourcePath!,
            text: sourceText
          },
          claims,
          summaryText,
          structuredData: data
        })
        artifacts.set(verified.artifactId, verified)
        return {
          remoteTaskId: task.id,
          output: { ...data, summary: summaryText, remoteTaskId: task.id },
          artifactIds: [verified.artifactId],
          verification: verified.verification,
          costUsd: 0
        }
      },
      evaluateGate: async (ctx, node, evalRoot) =>
        evaluatePipelineGate(
          {
            getArtifact: async (id) => artifacts.get(id) ?? null,
            getManyArtifactSummaries: async (ids) =>
              ids
                .map((id) => artifacts.get(id))
                .filter((a): a is PelagoVerifiedArtifact => Boolean(a))
                .map(({ sources, parts: _parts, spans, ...rest }) => ({
                  ...rest,
                  sourceLabels: sources.map((s) => s.label),
                  spanCount: spans.length
                })),
            checkSourceFreshness: async (art) =>
              art.sources.map((s, idx) => ({
                sourceIndex: idx,
                label: s.label,
                status: 'fresh' as const
              }))
          },
          {
            gate: node.gate,
            evalRoot,
            prevStepArtifactIds: ctx.lastArtifactIds,
            runArtifactIds: ctx.run.artifactIds,
            runId: ctx.run.runId
          }
        ),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      createApprovalProposal: async () => 'prop-1',
      settleApprovalProposal: async () => undefined,
      notifyChanged: () => undefined
    })

    const localDef = await dbStore.upsertDefinition(
      makeDef(
        'pipe-zero-trust-a2a',
        {
          id: 'verify-loop',
          kind: 'loop',
          title: 'Partner Audit Loop',
          maxIterations: 3,
          onExhausted: 'fail',
          body: [
            {
              id: 'call-partner',
              kind: 'remote_agent_step',
              title: 'Ask Partner Team',
              peerId: 'peer-finance',
              skillId: 'skill-audit',
              promptTemplate: 'Verify Q3 growth figure from report.',
              verifyAgainstSourcePathTemplate: '{{input.sourceFile}}'
            },
            {
              id: 'local-grounding-gate',
              kind: 'gate_step',
              title: '0-Token Local Grounding Gate',
              gate: { kind: 'grounding', minGroundingRate: 0.99, requireFreshSources: true },
              onFail: 'loop_continue'
            }
          ]
        },
        {
          name: 'Zero-Trust Partner Audit',
          description: 'Calls partner A2A agent and verifies locally at 0 tokens',
          maxTotalCostUsd: 1,
          maxDurationMs: 30_000
        }
      )
    )

    const started = await localEngine.startRun({
      pipelineId: localDef.pipelineId,
      input: { sourceFile },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await localEngine.waitForRun(started.runId)

    expect(settled?.status).toBe('completed')
    expect(attempt).toBe(2)
    expect(receivedPrompts).toHaveLength(2)
    expect(receivedPrompts[1]).toContain('Rework Feedback')
    expect(receivedPrompts[1]).toContain('revenue growth was 81.5%')
    expect(settled?.artifactIds).toHaveLength(2)
    const finalArt = artifacts.get(settled!.artifactIds[1]!)!
    expect(finalArt.producerKind).toBe('a2a_remote')
    expect(finalArt.verification.verdict).toBe('verified')
    expect(finalArt.verification.groundingRate).toBe(1)

    // External (actsForOwner: false) run MUST be blocked from invoking remote_agent_step
    const extStart = await localEngine.startRun({
      pipelineId: localDef.pipelineId,
      input: { sourceFile },
      triggerKind: 'a2a',
      provenance: 'external',
      actsForOwner: false
    })
    const extSettled = await localEngine.waitForRun(extStart.runId)
    expect(extSettled?.status).toBe('failed')
    expect(extSettled?.errorMessage).toContain('External runs cannot invoke remote_agent_step')
  })
})
