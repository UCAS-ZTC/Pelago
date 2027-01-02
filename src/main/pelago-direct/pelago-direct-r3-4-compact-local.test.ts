import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { encodeIrToAnthropicRequest } from '../model-fabric/model-fabric-anthropic-request-codec'
import { encodeIrToOpenAiChatRequest } from '../model-fabric/model-fabric-openai-request-encoder'
import { parseOpenAiChatResponseToIr } from '../model-fabric/model-fabric-openai-response-codec'
import {
  isLikelyOllamaEndpoint,
  parseOllamaShowMetadata
} from '../model-fabric/model-fabric-ollama-probe'
import {
  mergeDiscoveredModels,
  probeModelFabricProvider
} from '../model-fabric/model-fabric-provider-probe'
import { parseOpenAiChatSseStream } from '../model-fabric/model-fabric-sse-openai-chat-parser'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { PELAGO_DIRECT_COLLAB_TOOLS } from './pelago-direct-collab-tool-defs'
import {
  createCompactToolController,
  ENABLE_TOOLS_TOOL_NAME
} from './pelago-direct-compact-tools'
import { estimatePromptAndToolsTokens } from './pelago-direct-context-budget'
import {
  defaultDirectContextWindowTokens,
  resolveDirectContextProfile
} from './pelago-direct-context-usage'
import {
  clearModelToolsUnsupportedCache,
  isContextWindowOverflowError,
  isModelToolsKnownUnsupported,
  isUnsupportedToolsError
} from './pelago-direct-error-recovery'
import { parseDirectToolArgsJson } from './pelago-direct-journal-input'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { isLikelyUnsupportedToolImageError } from './pelago-direct-turn-images'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import { buildDirectTurnSystemPrompts } from './pelago-direct-turn-prompts'

function makeProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'ollama-local',
    label: 'Ollama Local',
    presetId: 'ollama',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    authHeaderMode: 'none',
    enabled: true,
    keys: [],
    models: [{ id: 'qwen2.5:7b', discovered: true, enabled: true }],
    failover: { cooldownMs: 15_000, maxAttempts: 1 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeFakeStream(events: readonly Record<string, unknown>[], modelId = 'qwen2.5:7b') {
  return {
    providerId: 'ollama-local',
    modelId,
    protocol: 'openai-chat' as const,
    events: (async function* () {
      for (const ev of events) {
        yield ev as never
      }
    })(),
    getUsage: () => ({ inputTokens: 420, outputTokens: 80, cacheReadTokens: 0, cacheCreationTokens: 0 })
  }
}

function makeSink() {
  const items: unknown[] = []
  return {
    items,
    appendItem: vi.fn((_id, body) => {
      items.push(body)
    }),
    bindLiveText: vi.fn(),
    publishLiveText: vi.fn(),
    setContextUsage: vi.fn(),
    publish: vi.fn()
  }
}

afterEach(() => {
  clearModelToolsUnsupportedCache()
})

describe('R3-4 model capability profiling, Ollama probe, and num_ctx alignment', () => {
  it('resolves realistic local defaults vs cloud defaults and conservative route group minimums', async () => {
    expect(defaultDirectContextWindowTokens('gemini-2.5-pro')).toBe(1_000_000)
    expect(defaultDirectContextWindowTokens('claude-sonnet-4-6')).toBe(200_000)
    expect(defaultDirectContextWindowTokens('llama3:8b', { isLocalProvider: true })).toBe(8_192)
    expect(defaultDirectContextWindowTokens('qwen2.5:3b', { isLocalProvider: true })).toBe(16_384)
    expect(defaultDirectContextWindowTokens('qwen2.5:7b', { isLocalProvider: true })).toBe(32_768)
    expect(defaultDirectContextWindowTokens('custom-local-model', { isLocalProvider: true })).toBe(16_384)

    const ollamaProv = makeProvider({
      models: [
        { id: 'qwen2.5:7b', contextWindow: 16_384, supportsTools: true, enabled: true },
        { id: 'llama3:8b', supportsTools: false, enabled: true }
      ]
    })
    const cloudProv = makeProvider({
      id: 'openai-cloud',
      presetId: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      models: [{ id: 'gpt-4o', contextWindow: 128_000, supportsTools: true, enabled: true }]
    })
    const store = {
      listProviders: async () => ({
        providers: [ollamaProv, cloudProv],
        routeGroups: [
          {
            id: 'mixed-group',
            label: 'Mixed Group',
            strategy: 'order' as const,
            enabled: true,
            targets: [
              { providerId: 'openai-cloud', modelId: 'gpt-4o', enabled: true },
              { providerId: 'ollama-local', modelId: 'qwen2.5:7b', enabled: true }
            ],
            createdAt: 1,
            updatedAt: 1
          }
        ],
        recoveredFromBackup: false
      })
    }

    const p1 = await resolveDirectContextProfile('ollama-local', 'qwen2.5:7b', store)
    expect(p1.contextWindowTokens).toBe(16_384)
    expect(p1.compactToolsMode).toBe(true)
    expect(p1.isOllamaEndpoint).toBe(true)
    expect(p1.supportsTools).toBe(true)

    const p2 = await resolveDirectContextProfile('ollama-local', 'llama3:8b', store)
    expect(p2.contextWindowTokens).toBe(8_192)
    expect(p2.supportsTools).toBe(false)

    const groupProfile = await resolveDirectContextProfile('pelago-group', 'mixed-group', store)
    expect(groupProfile.contextWindowTokens).toBe(16_384)
    expect(groupProfile.compactToolsMode).toBe(true)
  })

  it('distinguishes genuine Ollama endpoints from LM Studio / vLLM / cloud endpoints', () => {
    expect(isLikelyOllamaEndpoint(makeProvider({ baseUrl: 'http://127.0.0.1:11434/v1' }))).toBe(true)
    expect(isLikelyOllamaEndpoint(makeProvider({ presetId: 'custom', baseUrl: 'http://192.168.1.20:11434/v1' }))).toBe(true)
    expect(isLikelyOllamaEndpoint(makeProvider({ presetId: 'ollama', baseUrl: 'http://127.0.0.1:1234/v1' }))).toBe(false)
    expect(isLikelyOllamaEndpoint(makeProvider({ presetId: 'ollama', baseUrl: 'http://127.0.0.1:8000/v1' }))).toBe(false)
    expect(isLikelyOllamaEndpoint(makeProvider({ presetId: 'openai', baseUrl: 'https://api.openai.com/v1' }))).toBe(false)
  })

  it('probes /v1/models + Ollama /api/show to populate contextWindow, supportsTools, and vision without clobbering user settings', async () => {
    const parsedShow = parseOllamaShowMetadata({
      model_info: { 'qwen2.context_length': 131072 },
      parameters: 'temperature 0.7\nnum_ctx 16384',
      capabilities: ['completion', 'tools', 'vision']
    })
    expect(parsedShow).toEqual({ contextWindow: 16384, supportsTools: true, hasVision: true })

    // Without explicit num_ctx, architecture max 131072 caps conservatively at 32768 so compact mode stays active.
    const unconfiguredShow = parseOllamaShowMetadata({
      model_info: { 'llama.context_length': 131072 },
      capabilities: ['completion', 'tools']
    })
    expect(unconfiguredShow.contextWindow).toBe(32768)

    const fetchMock = vi.fn(async (input: { url: string }) => {
      if (input.url.endsWith('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'qwen2.5:7b', object: 'model' },
              { id: 'tinyllama:latest', object: 'model' }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (input.url.endsWith('/api/show')) {
        return new Response(
          JSON.stringify({
            model_info: { 'llama.context_length': 32768 },
            capabilities: ['completion', 'tools']
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response('not found', { status: 404 })
    })

    const res = await probeModelFabricProvider({
      provider: makeProvider(),
      keys: [],
      fetchUpstream: fetchMock as never
    })
    expect(res.ok).toBe(true)
    expect(res.discoveredModels[0]?.contextWindow).toBe(32768)
    expect(res.discoveredModels[0]?.supportsTools).toBe(true)

    const merged = mergeDiscoveredModels(
      [{ id: 'qwen2.5:7b', contextWindow: 8192, supportsTools: false, enabled: true }],
      res.discoveredModels
    )
    // User's manual override is preserved while newly discovered entries carry probed metadata.
    expect(merged[0]?.contextWindow).toBe(8192)
    expect(merged[0]?.supportsTools).toBe(false)
    expect(merged[1]?.contextWindow).toBe(32768)
    expect(merged[1]?.supportsTools).toBe(true)
  })

  it('emits Ollama options.num_ctx only when requested and clamps Anthropic default max_tokens on small windows', () => {
    const baseIr: ModelFabricIrRequest = {
      model: 'qwen2.5:7b',
      system: ['You are helpful.'],
      messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hi' }] }],
      tools: [],
      stream: true
    }
    const withOllama = encodeIrToOpenAiChatRequest({ ...baseIr, ollamaNumCtx: 16384 }, 'qwen2.5:7b')
    expect(withOllama.options).toEqual({ num_ctx: 16384 })
    const withoutOllama = encodeIrToOpenAiChatRequest(baseIr, 'gpt-4o')
    expect(withoutOllama.options).toBeUndefined()

    const smallAnthropic = encodeIrToAnthropicRequest(
      { ...baseIr, targetContextWindowTokens: 8192 },
      'qwen2.5:7b'
    )
    expect(smallAnthropic.max_tokens).toBe(Math.floor(8192 * 0.2))
    const smallThinkingAnthropic = encodeIrToAnthropicRequest(
      { ...baseIr, targetContextWindowTokens: 8192, reasoningEffort: 'high' },
      'qwen3:8b'
    )
    expect(Number(smallThinkingAnthropic.max_tokens)).toBeLessThanOrEqual(Math.floor(8192 * 0.25))
    const largeAnthropic = encodeIrToAnthropicRequest(
      { ...baseIr, targetContextWindowTokens: 200_000 },
      'claude-sonnet-4-6'
    )
    expect(largeAnthropic.max_tokens).toBe(8192)
  })
})

describe('R3-4 compact tiered tool loading & on-demand expansion', () => {
  it('cuts Bot Manager turn-1 prompt + tool token overhead by >65% and dynamically expands categories', () => {
    const fullTools = toolsForDirectMode(null, 'default', [], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true)
    const fullPrompts = buildDirectTurnSystemPrompts({
      hasExposedMcp: false,
      hasWebAccess: true,
      hasControlledBrowser: true,
      hasVaultProxy: true,
      liveStandingInstructions: 'Company charter rules and standard operating directives.'
    })
    const fullTokens = estimatePromptAndToolsTokens(fullPrompts, fullTools)

    const ctrl = createCompactToolController(fullTools)
    const compactTools = ctrl.getActiveTools()
    const compactPrompts = buildDirectTurnSystemPrompts({
      hasExposedMcp: false,
      hasWebAccess: true,
      hasControlledBrowser: true,
      hasVaultProxy: true,
      liveStandingInstructions: 'Company charter rules and standard operating directives.',
      compactMode: true,
      deferredToolCategories: ctrl.getDeferredCategories()
    })
    const compactTokens = estimatePromptAndToolsTokens(compactPrompts, compactTools)
    // The tools for saved services load later, so the prompt says that they exist.
    expect(compactTools.some((t) => t.name.startsWith('vault_'))).toBe(false)
    expect(compactPrompts.join('\n')).toContain('Category "vault" holds the services your owner saved with a key')

    expect(fullTools.length).toBeGreaterThanOrEqual(30)
    // Two of them only for who has people below them: handing out and judging work. One is there because whoever did not
    // see it looked for a price in the files and then asked the owner or made it up: `shared_memory_read`.
    expect(compactTools.length).toBeLessThanOrEqual(20)
    expect(compactTools.map((t) => t.name)).toEqual(expect.arrayContaining(['delegation_dispatch', 'delegation_action']))
    const member = fullTools.filter((t) => t.name !== 'delegation_dispatch' && t.name !== 'delegation_action')
    expect(createCompactToolController(member).getActiveTools().length).toBeLessThanOrEqual(18)
    // The standing instructions tell every employee to call it, so it is there from the first turn.
    expect(compactTools.some((t) => t.name === 'approval_request')).toBe(true)
    expect(compactTools.some((t) => t.name === ENABLE_TOOLS_TOOL_NAME)).toBe(true)
    const reductionRatio = 1 - compactTokens / fullTokens
    expect(reductionRatio).toBeGreaterThan(0.65)

    // Expanding browser + dev_code adds their full schemas immediately.
    const expanded = ctrl.expand({ categories: ['browser', 'dev_code'] })
    expect(expanded.activated).toContain('browser_open')
    expect(expanded.activated).toContain('code_task_start')
    const afterTools = ctrl.getActiveTools()
    expect(afterTools.some((t) => t.name === 'browser_open')).toBe(true)
    expect(afterTools.some((t) => t.name === 'code_task_start')).toBe(true)
  })

  it('never leaks unauthorized tools in plan or look-around mode via enable_tools', () => {
    const planTools = toolsForDirectMode(null, 'plan', [], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true)
    const ctrl = createCompactToolController(planTools)
    const expanded = ctrl.expand({ names: ['write_file', 'run_shell', 'delete_file', 'code_task_start'] })
    expect(expanded.activated).toEqual([])
    expect(ctrl.getActiveTools().some((t) => t.name === 'write_file' || t.name === 'run_shell')).toBe(false)
  })

  it('dynamically unlocks deferred tools across iterations inside runPelagoDirectTurnLoop via enable_tools', async () => {
    const seenToolNamesPerIter: string[][] = []
    let iter = 0
    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      iter += 1
      seenToolNamesPerIter.push(ir.tools.map((t) => t.name))
      if (iter === 1) {
        return makeFakeStream([
          { kind: 'block_start', blockKey: 'tc0', blockKind: 'tool_call', callId: 'c_expand', name: ENABLE_TOOLS_TOOL_NAME },
          { kind: 'block_delta', blockKey: 'tc0', deltaType: 'tool_args', text: '{"categories":["web_research"]}' },
          { kind: 'block_stop', blockKey: 'tc0' },
          { kind: 'stream_end', stopReason: 'tool_use' }
        ])
      }
      return makeFakeStream([
        { kind: 'block_start', blockKey: 't0', blockKind: 'text' },
        { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Web research tools enabled.' },
        { kind: 'block_stop', blockKey: 't0' },
        { kind: 'stream_end', stopReason: 'end_turn' }
      ])
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-compact-expand',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 't-exp' },
      selection: { providerId: 'ollama-local', modelId: 'qwen2.5:7b' },
      policyVerified: true,
      systemPrompts: ['Compact mode system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Fetch a webpage for me.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: {
        streamIr,
        store: {
          listProviders: async () => ({
            providers: [makeProvider({ models: [{ id: 'qwen2.5:7b', contextWindow: 16_384, enabled: true }] })],
            routeGroups: [],
            recoveredFromBackup: false
          })
        } as never
      },
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('completed')
    expect(seenToolNamesPerIter).toHaveLength(2)
    expect(seenToolNamesPerIter[0]).toContain(ENABLE_TOOLS_TOOL_NAME)
    expect(seenToolNamesPerIter[0]).not.toContain('web_fetch')
    expect(seenToolNamesPerIter[1]).toContain('web_fetch')
    expect(seenToolNamesPerIter[1]).toContain('extract_grounded')
  })
})

describe('R3-4 tolerant tool-call JSON repair & non-string codec arguments', () => {
  it('repairs markdown fences, double-encoded JSON, trailing commas, unescaped newlines, and stray wrappers', () => {
    const fenced = parseDirectToolArgsJson('```json\n{"path": "README.md",}\n```')
    expect(fenced.ok).toBe(true)
    if (fenced.ok) {
      expect(fenced.value).toEqual({ path: 'README.md' })
      expect(fenced.repaired).toBe(true)
    }

    const doubleEncoded = parseDirectToolArgsJson('"{\\"path\\":\\"src/app.ts\\",\\"start_line\\":1}"')
    expect(doubleEncoded.ok).toBe(true)
    if (doubleEncoded.ok) {
      expect(doubleEncoded.value).toEqual({ path: 'src/app.ts', start_line: 1 })
    }

    const rawNewlinesAndComma = parseDirectToolArgsJson(
      '{"path": "notes.md", "content": "line 1\nline 2\tindented", "tags": ["a", "b",],}'
    )
    expect(rawNewlinesAndComma.ok).toBe(true)
    if (rawNewlinesAndComma.ok) {
      expect(rawNewlinesAndComma.value).toEqual({
        path: 'notes.md',
        content: 'line 1\nline 2\tindented',
        tags: ['a', 'b']
      })
    }

    const extraBrace = parseDirectToolArgsJson('Sure, calling tool: {"pattern": "TODO"}}')
    expect(extraBrace.ok).toBe(true)
    if (extraBrace.ok) {
      expect(extraBrace.value).toEqual({ pattern: 'TODO' })
    }
  })

  it('strictly rejects prototype pollution keys, arrays, primitives, and malformed payloads', () => {
    const proto = parseDirectToolArgsJson('{"__proto__": {"polluted": true}, "path": "a.ts"}')
    expect(proto.ok).toBe(false)
    const nestedProto = parseDirectToolArgsJson('```json\n{"nested": {"constructor": {"x": 1}},}\n```')
    expect(nestedProto.ok).toBe(false)
    expect(parseDirectToolArgsJson('[1, 2, 3]').ok).toBe(false)
    expect(parseDirectToolArgsJson('not json at all').ok).toBe(false)
  })

  it('preserves object-typed function.arguments in OpenAI Chat non-streaming & SSE codecs', async () => {
    const nonStream = parseOpenAiChatResponseToIr({
      id: 'chat_1',
      model: 'qwen2.5:7b',
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            tool_calls: [
              { id: 'c1', type: 'function', function: { name: 'read_file', arguments: { path: 'a.txt' } } }
            ]
          }
        }
      ]
    })
    expect(nonStream.parts[0]).toMatchObject({
      kind: 'tool_call',
      name: 'read_file',
      argsJson: '{"path":"a.txt"}'
    })

    const ssePayload = `data: ${JSON.stringify({
      id: 'chat_2',
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, id: 'c2', function: { name: 'list_files', arguments: { path: 'src' } } }
            ]
          },
          finish_reason: 'tool_calls'
        }
      ]
    })}\n\ndata: [DONE]\n\n`
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(ssePayload))
        controller.close()
      }
    })
    const events: unknown[] = []
    for await (const ev of parseOpenAiChatSseStream(stream, { model: 'qwen2.5:7b' })) {
      events.push(ev)
    }
    const delta = events.find(
      (e): e is { kind: string; deltaType?: string; text?: string } =>
        typeof e === 'object' && e !== null && (e as { deltaType?: string }).deltaType === 'tool_args'
    )
    expect(delta?.text).toBe('{"path":"src"}')
  })
})

describe('R3-4 unsupported-tools graceful degradation & error separation', () => {
  it('separates unsupported-tools and context-overflow 400s from tool-image 400s', () => {
    const toolErr = Object.assign(
      new Error('registry.ollama.ai/library/llama3:8b does not support tools'),
      { status: 400 }
    )
    const ctxErr = Object.assign(
      new Error("This model's maximum context length is 8192 tokens."),
      { status: 400 }
    )
    expect(isUnsupportedToolsError(toolErr)).toBe(true)
    expect(isLikelyUnsupportedToolImageError(toolErr)).toBe(false)
    expect(isContextWindowOverflowError(ctxErr)).toBe(true)
    expect(isLikelyUnsupportedToolImageError(ctxErr)).toBe(false)
  })

  it('automatically retries in plain-chat mode on 400 unsupported tools and caches capability across turns', async () => {
    const capturedToolsCounts: number[] = []
    const notices: string[] = []
    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      capturedToolsCounts.push(ir.tools.length)
      if (ir.tools.length > 0) {
        throw Object.assign(
          new Error('registry.ollama.ai/library/tinyllama does not support tools'),
          { status: 400 }
        )
      }
      return makeFakeStream(
        [
          { kind: 'block_start', blockKey: 't0', blockKind: 'text' },
          { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Direct chat reply without tools.' },
          { kind: 'block_stop', blockKey: 't0' },
          { kind: 'stream_end', stopReason: 'end_turn' }
        ],
        'tinyllama'
      )
    })

    const baseParams = {
      sessionId: 'sess-chat-only-1',
      agent: 'pelago-direct' as const,
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn' as const, turnItemId: 'turn-1' },
      selection: { providerId: 'ollama-local', modelId: 'tinyllama' },
      policyVerified: true,
      systemPrompts: ['You are Pelago Direct.'],
      history: [],
      userParts: [{ kind: 'text' as const, text: 'Explain photosynthesis briefly.' }],
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: {
        streamIr,
        store: {
          listProviders: async () => ({
            providers: [makeProvider()],
            routeGroups: [],
            recoveredFromBackup: false
          })
        } as never
      },
      signal: new AbortController().signal,
      emitNotice: (text: string) => notices.push(text)
    }

    const r1 = await runPelagoDirectTurnLoop(baseParams)
    expect(r1.outcome).toBe('completed')
    expect(capturedToolsCounts[0]).toBeGreaterThan(0)
    expect(capturedToolsCounts[1]).toBe(0)
    expect(notices.some((n) => n.includes('plain-chat mode'))).toBe(true)
    expect(isModelToolsKnownUnsupported('ollama-local', 'tinyllama')).toBe(true)

    // Turn 2 immediately sends 0 tools without wasting a failing 400 round-trip.
    const r2 = await runPelagoDirectTurnLoop({ ...baseParams, sink: makeSink() })
    expect(r2.outcome).toBe('completed')
    expect(capturedToolsCounts).toHaveLength(3)
    expect(capturedToolsCounts[2]).toBe(0)
  })
})
