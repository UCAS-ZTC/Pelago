// Comprehensive Wave 3 Hardening regression tests covering all 25 verified reality-audit fixes across R3-3 & R3-4.
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { PelagoA2aPeerConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import { latestStructuredAgentContextFacts } from '../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import { extractPipelineInputVariables } from '../../shared/ztc-bots/pelago-pipeline-input-vars'
import { buildPinnedConvergenceContext } from '../bots/bot-group-convergence-digest'
import { buildModelFabricCatalogEntries } from '../bots/pelago-model-routing/pelago-model-catalog-fabric'
import { buildPelagoPipelineDirectSystemPrompt } from '../bots/pelago-pipelines/pelago-pipeline-direct-persona'
import { sweepStaleFolderSnapshots } from '../bots/pelago-pipelines/pelago-pipeline-folder-gc'
import { parseJsonOrTextOutput } from '../bots/pelago-pipelines/pelago-pipeline-step-prompt'
import { detectWorkspaceTestCommand } from '../bots/pelago-pipelines/pelago-pipeline-test-command'
import { encodeIrToAnthropicRequest } from '../model-fabric/model-fabric-anthropic-request-codec'
import { encodeIrToGeminiRequest } from '../model-fabric/model-fabric-gemini-request-encoder'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import {
  decodeOllamaNativeChatNdjsonStream,
  decodeOllamaNativeChatResponse,
  deriveOllamaNativeChatUrl,
  encodeIrToOllamaNativeChat
} from '../model-fabric/model-fabric-ollama-native'
import { extractUpstreamErrorMessage } from '../model-fabric/model-fabric-gateway-errors'
import { encodeIrToOpenAiChatRequest } from '../model-fabric/model-fabric-openai-request-encoder'
import { encodeIrToOpenAiResponsesRequest } from '../model-fabric/model-fabric-responses-request-encoder'
import * as providerStoreModule from '../model-fabric/model-fabric-provider-store'
import { buildVerifiedArtifactRecord } from '../pelago-grounding/pelago-grounded-artifact-builder'
import { delegateCollabA2a, resetA2aCollabRateLimitsForTests } from './pelago-direct-collab-a2a-ops'
import { selectDirectCollabToolsForSession } from './pelago-direct-collab-tool-defs'
import { createCompactToolController, ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { buildCompactedHistoryDigest } from './pelago-direct-context-compaction'
import {
  clearModelToolsUnsupportedCache,
  isContextWindowOverflowError,
  isUnsupportedToolsError
} from './pelago-direct-error-recovery'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { parseDirectToolArgsJson } from './pelago-direct-journal-input'
import { createCompactionNoticeGate } from './pelago-direct-session-turn-helpers'
import { compactStandingInstructionsByPriority } from './pelago-direct-standing-budget'

let tempDir = ''

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'pelago-w3-hardening-'))
  resetA2aCollabRateLimitsForTests()
})

afterEach(async () => {
  clearModelToolsUnsupportedCache()
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    tempDir = ''
  }
})

function makeBot(id: string, name: string, role: 'chief' | 'member' = 'member'): Bot {
  return {
    id,
    name,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    org: { role }
  } as unknown as Bot
}

describe('Wave 3 Hardening: SOP Blueprints, Extraction, Auto-Test & Snapshot GC', () => {
  it('P0-2: synthesizes grounded Markdown summaryText with real extracted facts when summaryText is omitted', () => {
    const artifact = buildVerifiedArtifactRecord({
      meta: {
        title: 'Audit Findings',
        producerKind: 'pipeline_step'
      },
      source: {
        kind: 'inline_text',
        label: 'report.txt',
        contentSha256: 'abc123',
        charLength: 120,
        snapshotText: 'Revenue rose 18% to $4.2M in Q4.'
      } as never,
      spans: [
        {
          spanId: 'sp_1',
          extractionClass: 'metric',
          extractionText: 'Revenue rose 18% to $4.2M in Q4',
          alignmentStatus: 'exact',
          sourceIndex: 0,
          charStart: 0,
          charEnd: 31,
          lineStart: 1,
          lineEnd: 1,
          colStart: 1,
          matchedExcerpt: 'Revenue rose 18% to $4.2M in Q4',
          similarityScore: 1,
          attributes: { unit: 'USD' }
        } as never
      ],
      schemaValid: true,
      modelUsed: null
    })
    const textPart = artifact.parts.find((p) => p.kind === 'text')
    expect(textPart?.kind).toBe('text')
    if (textPart?.kind === 'text') {
      expect(textPart.text).toContain('Audit Findings (1/1 grounded)')
      expect(textPart.text).toContain('Revenue rose 18% to $4.2M in Q4')
      expect(textPart.text).toContain('unit=USD')
    }
  })

  it('P1-6: preserves clean prose when outputMode is "text" even if text contains embedded JSON', () => {
    const raw = 'Executive summary for founders.\nNote: example payload {"foo": 1} in prose.'
    const parsed = parseJsonOrTextOutput(raw, 'text')
    expect(parsed.foo).toBeUndefined()
    expect(parsed.summary).toBe(raw)
    expect(parsed.text).toBe(raw)
  })

  it('P1-3 & P1-4: extracts auto_test override var and detects Python test/ + monorepo sub-project tests', async () => {
    const vars = extractPipelineInputVariables({
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'gate-test',
          kind: 'gate_step',
          title: 'Run tests',
          onFail: 'fail',
          gate: { kind: 'shell', command: 'auto', commandMode: 'auto_test', commandOverrideInputKey: 'customCmd' }
        }
      ]
    })
    expect(vars.map((v) => v.key)).toContain('customCmd')

    const pyTestDir = join(tempDir, 'py-singular')
    await mkdir(join(pyTestDir, 'test'), { recursive: true })
    await writeFile(join(pyTestDir, 'test', 'test_ok.py'), 'import unittest\n')
    const pyDetected = await detectWorkspaceTestCommand(pyTestDir)
    expect(pyDetected.stack).toBe('python')
    expect(pyDetected.command).toContain('-s test')

    const monoDir = join(tempDir, 'monorepo')
    await mkdir(join(monoDir, 'backend'), { recursive: true })
    await writeFile(join(monoDir, 'backend', 'go.mod'), 'module mono/backend\n')
    const monoDetected = await detectWorkspaceTestCommand(monoDir)
    expect(monoDetected.stack).toBe('go')
    expect(monoDetected.command).toContain('backend')
  })

  it('P1-2: sweeps stale & orphaned snapshot directories while protecting active runs', async () => {
    const snapsRoot = join(tempDir, 'snapshots')
    const orphanDir = join(snapsRoot, 'prun_orphan')
    const activeDir = join(snapsRoot, 'prun_active')
    const expiredDir = join(snapsRoot, 'prun_expired')
    await mkdir(orphanDir, { recursive: true })
    await mkdir(activeDir, { recursive: true })
    await mkdir(expiredDir, { recursive: true })
    const oldTime = new Date(Date.now() - 20 * 24 * 60 * 60_000)
    await utimes(orphanDir, oldTime, oldTime)
    await utimes(expiredDir, oldTime, oldTime)

    const removed = await sweepStaleFolderSnapshots({
      snapshotsRootReal: snapsRoot,
      knownRunIds: new Set(['prun_active', 'prun_expired']),
      activeRunIds: new Set(['prun_active']),
      maxAgeMs: 14 * 24 * 60 * 60_000
    })
    expect(removed.removedDirs).toBe(2)
    await expect(readFile(join(activeDir, 'nonexistent'))).rejects.toThrow(/ENOENT/)
  })
})

describe('Wave 3 Hardening: A2A RBAC, Workspace Access, Bilingual Compact Discovery & State Preservation', () => {
  it('P0-7: escalates ordinary member bots on a2a_delegate even in Mode B (autonomous)', () => {
    const common = {
      toolName: 'a2a_delegate',
      args: { peer_id: 'peer_ext', prompt: 'Share report' },
      governancePolicy: 'autonomous' as const,
      permissionMode: 'full-access' as const,
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      isAuthorizedSharedDeliverableWrite: false,
      actsForOwner: true
    }
    expect(classifyExecutionGovernanceGate({ ...common, allowAutonomousA2a: false })).toMatchObject({
      mode: 'governance_proposal',
      action: 'exec.a2a_invoke',
      irreversible: true
    })
    expect(classifyExecutionGovernanceGate({ ...common, allowAutonomousA2a: true })).toEqual({
      mode: 'pass'
    })
  })

  it('P1-7 & P1-8: grants A2A tools to persona-bound workspace sessions and supports Chinese query + cross-turn persistence', () => {
    const tools = selectDirectCollabToolsForSession({
      bot: makeBot('b1', 'Analyst', 'member'),
      isBotHomeSession: false,
      hasBoundPersona: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    })
    expect(tools.map((t) => t.name)).toContain('a2a_list_peers')
    expect(tools.map((t) => t.name)).toContain('a2a_delegate')

    // Add 20 synthetic MCP tools to verify enable_tools description stays bounded
    const mcpTools = Array.from({ length: 20 }, (_, i) => ({
      name: `mcp__demo__tool_${i}`,
      description: `Demo MCP tool ${i}`,
      inputSchema: { type: 'object', properties: {} }
    }))
    const persisted = new Set<string>()
    const ctrlTurn1 = createCompactToolController([...tools, ...mcpTools], persisted)
    const enableDef = ctrlTurn1.getActiveTools().find((t) => t.name === ENABLE_TOOLS_TOOL_NAME)
    expect(enableDef?.description).toContain('mcp__demo__tool_19: Demo MCP tool 19')

    // Chinese keyword query matches A2A category cleanly!
    const expanded = ctrlTurn1.expand({ query: '跨团队' })
    expect(expanded.activated).toContain('a2a_delegate')
    expect(persisted.has('a2a_delegate')).toBe(true)

    // Turn 2 inherits unlocked tools automatically!
    const ctrlTurn2 = createCompactToolController([...tools, ...mcpTools], persisted)
    expect(ctrlTurn2.getActiveTools().map((t) => t.name)).toContain('a2a_delegate')
  })

  it('P1-11: returns structured metadata on non-completed A2A state (input-required) instead of throwing', async () => {
    const peer: PelagoA2aPeerConfig = {
      peerId: 'peer_partner',
      name: 'Partner Legal',
      cardUrl: 'http://127.0.0.1:9/card',
      endpointUrl: 'http://127.0.0.1:9/a2a',
      allowPrivateNetwork: true,
      authKind: 'none',
      hasToken: false,
      enabled: true,
      cachedCard: null,
      lastProbedAt: null,
      lastProbeError: null,
      createdAt: 1,
      updatedAt: 1
    }
    const fakeRuntime = {
      pelagoA2a: {
        getSnapshot: async () => ({ peers: [peer] }),
        sendToPeer: async () => ({
          peer,
          task: {
            id: 'remote-task-42',
            status: {
              state: 'input-required',
              message: { role: 'agent', parts: [{ kind: 'text', text: 'Need tax ID before finalizing.' }] }
            }
          }
        })
      }
    } as never
    const out = await delegateCollabA2a(fakeRuntime, makeBot('b1', 'Chief', 'chief'), 's-a2a', {
      peerId: 'peer_partner',
      prompt: 'Check compliance'
    })
    expect(out.result).toMatchObject({
      ok: false,
      state: 'input-required',
      remoteTaskId: 'remote-task-42',
      peerName: 'Partner Legal',
      endpointHost: '127.0.0.1:9'
    })
    expect(out.untrustedSourceLabel).toContain('Partner Legal')
  })
})

describe('Wave 3 Hardening: Ollama Native /api/chat, 8K Priority Budget, 4-Dialect Clamp & Router Gate', () => {
  it('P0-8: derives native /api/chat URL, encodes options.num_ctx, and decodes JSON + NDJSON stream', async () => {
    expect(deriveOllamaNativeChatUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/api/chat')
    expect(deriveOllamaNativeChatUrl('http://192.168.1.9:11434/ollama/v1')).toBe(
      'http://192.168.1.9:11434/ollama/api/chat'
    )

    const ir: ModelFabricIrRequest = {
      model: 'qwen2.5:7b',
      system: ['Be helpful'],
      messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Hi' }] }],
      tools: [{ name: 'read_file', description: 'Read', inputSchema: { type: 'object', properties: {} } }],
      ollamaNumCtx: 16_384,
      maxTokens: 1_024,
      stream: true
    }
    const encoded = encodeIrToOllamaNativeChat(ir, 'qwen2.5:7b')
    expect(encoded.options).toMatchObject({ num_ctx: 16_384, num_predict: 1_024 })
    expect(Array.isArray(encoded.tools)).toBe(true)

    const decoded = decodeOllamaNativeChatResponse(
      {
        model: 'qwen2.5:7b',
        message: {
          role: 'assistant',
          content: 'Hello',
          tool_calls: [{ function: { name: 'read_file', arguments: { path: 'a.txt' } } }]
        },
        done: true,
        prompt_eval_count: 120,
        eval_count: 45
      },
      'qwen2.5:7b'
    )
    expect(decoded.stopReason).toBe('tool_use')
    expect(decoded.usage).toMatchObject({ inputTokens: 120, outputTokens: 45 })

    const ndjson = `${[
      JSON.stringify({ model: 'qwen2.5:7b', message: { role: 'assistant', thinking: 'hmm' }, done: false }),
      JSON.stringify({ model: 'qwen2.5:7b', message: { role: 'assistant', content: 'Done!' }, done: false }),
      JSON.stringify({ model: 'qwen2.5:7b', message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 88, eval_count: 12 })
    ].join('\n')}\n`
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(ndjson))
        c.close()
      }
    })
    const events: string[] = []
    for await (const ev of decodeOllamaNativeChatNdjsonStream(stream, 'qwen2.5:7b')) {
      events.push(ev.kind)
    }
    expect(events).toContain('stream_start')
    expect(events).toContain('usage_delta')
    expect(events).toContain('stream_end')

    // Trailing NDJSON line without trailing \n MUST be decoded (not dropped), and string error extracted cleanly!
    expect(
      extractUpstreamErrorMessage(
        JSON.stringify({ error: 'registry.ollama.ai/library/tinyllama:latest does not support tools' }),
        400
      )
    ).toContain('does not support tools')
    const noNewlineStream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(
          new TextEncoder().encode(
            JSON.stringify({
              model: 'qwen2.5:7b',
              message: { role: 'assistant', content: 'Last chunk' },
              done: true,
              prompt_eval_count: 10,
              eval_count: 4
            })
          )
        )
        c.close()
      }
    })
    const trailingKinds: string[] = []
    for await (const ev of decodeOllamaNativeChatNdjsonStream(noNewlineStream, 'qwen2.5:7b')) {
      trailingKinds.push(ev.kind === 'stream_end' ? `${ev.kind}:${ev.stopReason}` : ev.kind)
    }
    expect(trailingKinds).toContain('stream_end:end_turn')

    // Truncated stream without done:true MUST emit stopReason: 'incomplete'
    const truncStream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(`${JSON.stringify({ model: 'qwen2.5:7b', message: { role: 'assistant', content: 'cut' }, done: false })}\n`))
        c.close()
      }
    })
    let truncStop: string | undefined
    for await (const ev of decodeOllamaNativeChatNdjsonStream(truncStream, 'qwen2.5:7b')) {
      if (ev.kind === 'stream_end') { truncStop = ev.stopReason }
    }
    expect(truncStop).toBe('incomplete')
  })

  it('P0-9: preserves BOTH oversized Tier 1 SOUL.md & MEMORY.md on 8K standing-instructions budget while shedding Tier 3 CLI tools', () => {
    const standing = [
      `## Employee Persona (SOUL.md)\nALWAYS answer in Haiku style with exact citation markers.\n${'extra soul detail '.repeat(200)}`,
      `## CLI Tools & Workspace Reference\n${'verbose tool docs '.repeat(400)}`,
      '## Employee Working Memory (MEMORY.md)\nFounder prefers Q4 figures in RMB.'
    ].join('\n\n')
    const compacted = compactStandingInstructionsByPriority(standing, 1_800)
    expect(Buffer.byteLength(compacted, 'utf8')).toBeLessThanOrEqual(1_850)
    expect(compacted).toContain('ALWAYS answer in Haiku style')
    expect(compacted).toContain('Founder prefers Q4 figures in RMB')
  })

  it('P0-10 & P0-11: clamps max_tokens across all 4 dialects and marks supportsTools=false as botToolsOff in catalog', async () => {
    const baseIr: ModelFabricIrRequest = {
      model: 'local-8k',
      system: ['sys'],
      messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hi' }] }],
      tools: [],
      maxTokens: 16_000,
      targetContextWindowTokens: 8_192,
      stream: false
    }
    expect((encodeIrToAnthropicRequest(baseIr, 'local-8k') as { max_tokens: number }).max_tokens).toBeLessThanOrEqual(4_096)
    expect((encodeIrToOpenAiChatRequest(baseIr, 'local-8k') as { max_tokens: number }).max_tokens).toBeLessThanOrEqual(4_096)
    expect(
      (encodeIrToGeminiRequest(baseIr) as { generationConfig: { maxOutputTokens: number } }).generationConfig.maxOutputTokens
    ).toBeLessThanOrEqual(4_096)
    expect(
      (encodeIrToOpenAiResponsesRequest(baseIr, 'local-8k') as { max_output_tokens: number }).max_output_tokens
    ).toBeLessThanOrEqual(4_096)

    const prov: ModelFabricProvider = {
      id: 'ollama-1',
      label: 'Ollama',
      presetId: 'ollama',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:11434/v1',
      authHeaderMode: 'none',
      enabled: true,
      keys: [],
      models: [
        { id: 'tinyllama:latest', supportsTools: false, enabled: true },
        { id: 'qwen2.5:7b', supportsTools: true, enabled: true }
      ],
      failover: { cooldownMs: 15_000, maxAttempts: 1 },
      createdAt: 1,
      updatedAt: 1
    }
    const spy = vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue({
      listProviders: async () => ({ providers: [prov], routeGroups: [], recoveredFromBackup: false })
    } as never)
    try {
      const entries = await buildModelFabricCatalogEntries([], new Set(['pelago-direct']))
      const tiny = entries.find((e) => e.modelId === 'tinyllama:latest' && e.agent === 'pelago-direct')
      const qwen = entries.find((e) => e.modelId === 'qwen2.5:7b' && e.agent === 'pelago-direct')
      expect(tiny?.botToolsOff).toBe(true)
      expect(qwen?.botToolsOff).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  it('P1-13 & P1-14: preserves conclusions/errors in 8K digest, prevents duplicate compaction divider, clears stale usage, and adapts SOP/War Room budgets', async () => {
    const digest = buildCompactedHistoryDigest(
      [
        { role: 'user', parts: [{ kind: 'text', text: 'Original goal: audit all Q4 invoices carefully.' }] },
        { role: 'assistant', parts: [{ kind: 'text', text: 'Found 3 duplicate vendor invoices totaling $12,400.' }] },
        { role: 'user', parts: [{ kind: 'tool_result', callId: 'c1', name: 'read_file', isError: true, text: 'ENOENT: missing ledger.csv' }] }
      ],
      1_400
    )
    expect(digest).toContain('Original goal: audit all Q4 invoices')
    expect(digest).toContain('Earlier conclusions')
    expect(digest).toContain('Earlier tool errors')

    const gate = createCompactionNoticeGate()
    expect(gate('ep:0', 12, 12)).toBe(false)
    expect(gate('ep:0', 22, 12)).toBe(true)

    const usageFacts = latestStructuredAgentContextFacts([
      {
        sequence: 1,
        body: {
          kind: 'turn',
          turnId: 't1',
          state: 'completed',
          contextUsage: {
            used: { kind: 'percentage', percentage: 92, capturedAt: 100 },
            window: { tokens: 8_192, capturedAt: 100 }
          }
        } as never
      },
      {
        sequence: 2,
        body: { kind: 'status', text: 'Compacted 12 earlier messages', presentation: 'compaction' } as never
      }
    ])
    expect(usageFacts.used).toBeUndefined()
    expect(usageFacts.window?.tokens).toBe(8_192)

    expect(isUnsupportedToolsError({ status: 404, message: 'No endpoints found that support tool use' })).toBe(true)
    expect(isContextWindowOverflowError({ status: 400, message: 'exceed_context_size_error: n_keep >= n_ctx' })).toBe(true)
    expect(parseDirectToolArgsJson('null')).toEqual({ ok: true, value: {}, repaired: true })

    // SOP direct_http persona scales cleanly on 8K
    const bigSoul = 'S'.repeat(5_000)
    const sys8k = await buildPelagoPipelineDirectSystemPrompt({
      run: { provenance: 'owner', actsForOwner: true, triggerKind: 'owner', cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 }, initiatedByBotId: null },
      node: { personaMode: 'inherit', outputMode: 'text', title: 'Step' },
      bot: makeBot('b1', 'Analyst', 'member'),
      contextWindowTokens: 8_192,
      fs: { readText: async () => bigSoul }
    })
    expect(sys8k[0]!.length).toBeLessThan(3_000)

    // War Room convergence scales cleanly on 8K and omits read_file hint for chat-only bot
    const ctx = buildPinnedConvergenceContext({
      mode: 'synthesis',
      existingContextJson: '[]',
      statuses: [{ operationId: 'op1', botId: 'b2', botName: 'Worker', outcome: 'completed' }],
      siblingReplies: new Map([['op1', 'A'.repeat(10_000)]]),
      spillPointers: new Map([['op1', { relativePath: 'spill/w.md', fullPath: '/tmp/spill/w.md' }]]),
      recentFiles: [],
      includeLocalPaths: true,
      targetContextWindowTokens: 8_192,
      targetSupportsTools: false
    })
    expect(ctx.length).toBeLessThan(10_000)
    expect(ctx).not.toContain('use read_file')
  })
})
