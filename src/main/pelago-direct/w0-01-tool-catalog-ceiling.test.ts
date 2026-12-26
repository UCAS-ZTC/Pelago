// Unit tests for W0-01: large-context Pelago Direct compact tool ceiling & Model Routing Center outbound tool-count guard.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  guardOutboundIrToolCatalog,
  MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT,
  MODEL_FABRIC_TOOL_COUNT_WARN_THRESHOLD
} from '../model-fabric/model-fabric-inprocess-dispatch'
import type { ModelFabricIrRequest, ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { createModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import {
  COMPACT_TOOLS_COUNT_THRESHOLD,
  shouldEnableCompactToolsMode
} from './pelago-direct-context-usage'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { assembleTurnToolsAndBudget } from './pelago-direct-session-turn-prep'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import { prepareDirectTurnLoopState } from './pelago-direct-turn-loop-setup'

const tempDirs: string[] = []

function makeStore() {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-w0-01-'))
  tempDirs.push(dir)
  return createModelFabricProviderStore({ dataDir: dir })
}

function makeMcpTools(count: number): PelagoDirectMcpToolMeta[] {
  return Array.from({ length: count }, (_, idx) => {
    const qualifiedName = `mcp__ext__tool_${idx}`
    const description = `External MCP tool ${idx} with extended documentation payload.`
    return {
      qualifiedName,
      serverName: 'ext',
      serverDigest: 'ext00001',
      rawToolName: `tool_${idx}`,
      displayToolName: `tool_${idx}`,
      description,
      readOnlyHint: false,
      destructiveHint: false,
      irTool: {
        name: qualifiedName,
        description,
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } }
      }
    }
  })
}

function makeCloudProvider(contextWindow = 200_000): ModelFabricProvider {
  return {
    id: 'cloud-anth',
    label: 'Cloud Anthropic',
    presetId: 'anthropic',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    authHeaderMode: 'x-api-key',
    enabled: true,
    keys: [],
    models: [{ id: 'claude-sonnet-4-6', contextWindow, supportsTools: true, enabled: true }],
    failover: { cooldownMs: 15_000, maxAttempts: 1 },
    createdAt: 1,
    updatedAt: 1
  }
}

function makeFakeStream(events: readonly Record<string, unknown>[], modelId = 'claude-sonnet-4-6') {
  return {
    providerId: 'cloud-anth',
    modelId,
    protocol: 'anthropic-messages' as const,
    events: (async function* () {
      for (const ev of events) {
        yield ev as never
      }
    })(),
    getUsage: () => ({ inputTokens: 320, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 })
  }
}

function makeSink() {
  return {
    appendItem: vi.fn(),
    bindLiveText: vi.fn(),
    publishLiveText: vi.fn(),
    setContextUsage: vi.fn(),
    publish: vi.fn()
  }
}

afterEach(() => {
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W0-01: Large-context Pelago Direct tool catalog ceiling', () => {
  it('enables compact mode above 28 tools regardless of context window size', () => {
    expect(COMPACT_TOOLS_COUNT_THRESHOLD).toBe(28)
    expect(shouldEnableCompactToolsMode({ compactToolsMode: false }, 0)).toBe(false)
    expect(shouldEnableCompactToolsMode({ compactToolsMode: false }, 28)).toBe(false)
    expect(shouldEnableCompactToolsMode({ compactToolsMode: false }, 29)).toBe(true)
    expect(shouldEnableCompactToolsMode({ compactToolsMode: false }, 45)).toBe(true)
    expect(shouldEnableCompactToolsMode({ compactToolsMode: true }, 10)).toBe(true)
  })

  it('auto-activates compactToolController for >32K models when 35+ tools are authorized in turn-loop setup and turn-prep', async () => {
    const mcpTools = makeMcpTools(30)
    const notices: string[] = []
    const store = {
      listProviders: async () => ({
        providers: [makeCloudProvider(200_000)],
        routeGroups: [],
        recoveredFromBackup: false
      })
    }

    const prepared = await prepareDirectTurnLoopState(
      {
        sessionId: 'sess-w0-01-setup',
        agent: 'pelago-direct',
        launchDirectory: process.cwd(),
        turnScope: { kind: 'turn', turnItemId: 'turn-w0-01' },
        selection: { providerId: 'cloud-anth', modelId: 'claude-sonnet-4-6' },
        policyVerified: true,
        systemPrompts: ['System prompt'],
        history: [],
        userParts: [{ kind: 'text', text: 'Inspect files' }],
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        prompts: new PelagoDirectPromptRegistry(),
        sink: makeSink(),
        modelFabricService: { streamIr: vi.fn(), store } as never,
        signal: new AbortController().signal,
        mcpTools,
        emitNotice: (text) => notices.push(text)
      },
      4
    )

    expect(prepared.ok).toBe(true)
    if (prepared.ok) {
      expect(prepared.state.contextProfile.contextWindowTokens).toBe(200_000)
      expect(prepared.state.contextProfile.compactToolsMode).toBe(false)
      expect(prepared.state.compactToolController).toBeDefined()
      expect(prepared.state.compactToolController!.totalAuthorizedToolCount).toBeGreaterThanOrEqual(35)
      const activeTools = prepared.state.getActiveTools(false)
      expect(activeTools.length).toBeLessThanOrEqual(12)
      expect(activeTools.some((t) => t.name === ENABLE_TOOLS_TOOL_NAME)).toBe(true)
      expect(activeTools.some((t) => t.name === 'mcp__ext__tool_0')).toBe(false)
    }
    expect(notices.some((n) => n.includes('Compact tool mode enabled'))).toBe(true)

    // Verify turn-prep path (`assembleTurnToolsAndBudget`) also activates compact mode on 200K model with 35+ tools.
    const assembled = await assembleTurnToolsAndBudget({
      args: {
        sessionId: 'sess-w0-01-prep',
        fence: 1,
        spawnToken: 'tok-1',
        generation: 'gen-1',
        launchDirectory: process.cwd(),
        sink: makeSink(),
        reads: vi.fn() as never,
        readRecord: () => null,
        readBot: () => null,
        readOnlyMode: null,
        standingInstructions: null,
        initialOptions: {},
        onLifecycle: vi.fn(),
        prompts: new PelagoDirectPromptRegistry(),
        alwaysAllowed: new Set(),
        unlockedCompactTools: new Set(),
        permissionChoice: 'ask',
        turnId: 't-prep',
        turnIdentity: { provider: 'pelago-direct', sessionId: 'sess-w0-01-prep', itemId: 't-prep' },
        turnScope: { kind: 'turn', turnItemId: 't-prep' },
        userItemId: 'u-1',
        startedAt: Date.now(),
        requestedAt: Date.now(),
        text: 'hi',
        selection: { providerId: 'cloud-anth', modelId: 'claude-sonnet-4-6' },
        explicit: true,
        interactionMode: 'default',
        skipIds: new Set(),
        bot: null,
        isEnded: () => false,
        controller: new AbortController(),
        onDone: vi.fn()
      } as never,
      selection: { providerId: 'cloud-anth', modelId: 'claude-sonnet-4-6' },
      modelFabricService: { store } as never,
      mcpTools,
      webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] },
      governancePolicy: 'approval',
      liveBot: null,
      isBotHomeSession: false,
      hasBoundPersona: false,
      personaUnavailable: false,
      actsForOwner: true,
      liveStandingInstructions: null
    })

    expect(assembled.contextProfile.contextWindowTokens).toBe(200_000)
    expect(assembled.compactToolController).toBeDefined()
    expect(assembled.compactToolController!.totalAuthorizedToolCount).toBeGreaterThanOrEqual(35)
    expect(assembled.systemPrompts.some((p) => p.includes(ENABLE_TOOLS_TOOL_NAME))).toBe(true)
  })

  it('keeps >32K model on compact wire tools in runPelagoDirectTurnLoop when 35+ tools are present', async () => {
    const wireToolCounts: number[] = []
    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      wireToolCounts.push(ir.tools.length)
      return makeFakeStream([
        { kind: 'block_start', blockKey: 't0', blockKind: 'text' },
        { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Done.' },
        { kind: 'block_stop', blockKey: 't0' },
        { kind: 'stream_end', stopReason: 'end_turn' }
      ])
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-w0-01-loop',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 't-loop' },
      selection: { providerId: 'cloud-anth', modelId: 'claude-sonnet-4-6' },
      policyVerified: true,
      systemPrompts: ['You are Pelago Direct.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Say hello' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      mcpTools: makeMcpTools(30),
      modelFabricService: {
        streamIr,
        store: {
          listProviders: async () => ({
            providers: [makeCloudProvider(200_000)],
            routeGroups: [],
            recoveredFromBackup: false
          })
        } as never
      },
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('completed')
    expect(wireToolCounts).toHaveLength(1)
    expect(wireToolCounts[0]).toBeLessThanOrEqual(12)
  })
})

describe('W0-01: Model Routing Center outbound tool-count guard', () => {
  const meta = {
    sessionId: 'sess-guard',
    agent: 'pelago-direct' as const,
    selection: { providerId: 'p-chat', modelId: 'gpt-4o' }
  }

  function makeIrWithTools(tools: ModelFabricIrTool[]): ModelFabricIrRequest {
    return {
      model: 'gpt-4o',
      system: ['Be concise.'],
      messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hello' }] }],
      tools,
      stream: false
    }
  }

  function makeTool(name: string, description = 'desc'): ModelFabricIrTool {
    return { name, description, inputSchema: { type: 'object', properties: {} } }
  }

  it('does not warn at <=60 tools and logs a structured warning for 61..120 tools without truncating', () => {
    const warn = vi.fn()
    const okTools = Array.from({ length: MODEL_FABRIC_TOOL_COUNT_WARN_THRESHOLD }, (_, i) =>
      makeTool(`mcp__s__t_${i}`)
    )
    const rOk = guardOutboundIrToolCatalog(makeIrWithTools(okTools), meta, { warn })
    expect(rOk.warned).toBe(false)
    expect(rOk.truncated).toBe(false)
    expect(rOk.ir.tools).toHaveLength(60)
    expect(warn).not.toHaveBeenCalled()

    const warnTools = Array.from({ length: 75 }, (_, i) => makeTool(`mcp__s__t_${i}`))
    const rWarn = guardOutboundIrToolCatalog(makeIrWithTools(warnTools), meta, { warn })
    expect(rWarn.warned).toBe(true)
    expect(rWarn.truncated).toBe(false)
    expect(rWarn.ir.tools).toHaveLength(75)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toMatchObject({
      sessionId: 'sess-guard',
      toolCount: 75,
      warnThreshold: 60,
      hardLimit: 120
    })
  })

  it('enforces the >120 hard ceiling while preserving core tools and enable_tools in-process', async () => {
    const warn = vi.fn()
    // Put 135 MCP tools BEFORE core tools + enable_tools to prove core tools are never truncated away.
    const rawTools: ModelFabricIrTool[] = [
      ...Array.from({ length: 135 }, (_, i) =>
        makeTool(`mcp__bulk__tool_${i}`, 'x'.repeat(240))
      ),
      makeTool('read_file', 'Read file'),
      makeTool('edit_file', 'Edit file'),
      makeTool('run_shell', 'Run shell'),
      makeTool(ENABLE_TOOLS_TOOL_NAME, 'Enable deferred tools')
    ]
    const guarded = guardOutboundIrToolCatalog(makeIrWithTools(rawTools), meta, { warn })
    expect(guarded.warned).toBe(true)
    expect(guarded.truncated).toBe(true)
    expect(guarded.originalToolCount).toBe(139)
    expect(guarded.effectiveToolCount).toBe(MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT)
    expect(guarded.ir.tools).toHaveLength(120)
    const names = new Set(guarded.ir.tools.map((t) => t.name))
    expect(names.has('read_file')).toBe(true)
    expect(names.has('edit_file')).toBe(true)
    expect(names.has('run_shell')).toBe(true)
    expect(names.has(ENABLE_TOOLS_TOOL_NAME)).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)

    // End-to-end through ModelFabricRuntimeService.completeIrText & streamIr:
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-chat',
      presetId: 'openai',
      label: 'OpenAI Chat',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-4o', tier: 'balanced' }]
    })
    await store.addProviderKey('p-chat', { label: 'k1', secret: 'sk-test-guard-1111' })

    const outboundToolCounts: number[] = []
    const outboundToolNames: string[][] = []
    const fetchUpstream: UpstreamFetchFn = async (input) => {
      const payload = JSON.parse(Buffer.from(input.body ?? []).toString('utf8')) as {
        tools?: { function?: { name?: string } }[]
      }
      const list = (payload.tools ?? []).map((t) => t.function?.name ?? '')
      outboundToolCounts.push(list.length)
      outboundToolNames.push(list)
      if (input.headers?.accept === 'text/event-stream') {
        const sse = [
          'data: {"id":"c1","model":"gpt-4o","choices":[{"index":0,"delta":{"content":"ok-stream"},"finish_reason":null}]}\n\n',
          'data: {"id":"c1","model":"gpt-4o","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n'
        ].join('')
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      return new Response(
        JSON.stringify({
          id: 'chat_1',
          model: 'gpt-4o',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 2 }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const nonStream = await svc.completeIrText(meta, makeIrWithTools(rawTools))
      expect(nonStream.text).toBe('ok')
      const stream = await svc.streamIr(meta, { ...makeIrWithTools(rawTools), stream: true })
      for await (const _ev of stream.events) {
        // drain
      }
      expect(outboundToolCounts).toEqual([120, 120])
      expect(outboundToolNames[0]).toContain('read_file')
      expect(outboundToolNames[0]).toContain(ENABLE_TOOLS_TOOL_NAME)
      expect(outboundToolNames[1]).toContain('run_shell')
      expect(warnSpy).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
      svc.close()
    }
  })

  it('preserves ir.toolChoice forced/allowed_tools past index 120 and slices overflow descriptions by Unicode code points', () => {
    const warn = vi.fn()
    // Build a description with a surrogate-pair emoji right across UTF-16 index 158..160.
    const emojiDesc = `${'a'.repeat(158)}\u{1F680}\u{20000}trailing-text`
    const rawTools: ModelFabricIrTool[] = [
      ...Array.from({ length: 135 }, (_, i) =>
        makeTool(`mcp__bulk__tool_${i}`, i === 0 ? emojiDesc : 'y'.repeat(240))
      ),
      makeTool('read_file', 'Read file'),
      makeTool(ENABLE_TOOLS_TOOL_NAME, 'Enable deferred tools')
    ]

    const forcedSingle = guardOutboundIrToolCatalog(
      { ...makeIrWithTools(rawTools), toolChoice: { kind: 'tool', name: 'mcp__bulk__tool_134' } },
      meta,
      { warn }
    )
    expect(forcedSingle.truncated).toBe(true)
    expect(forcedSingle.ir.tools).toHaveLength(120)
    expect(forcedSingle.ir.tools[0]?.name).toBe('mcp__bulk__tool_134')
    const compactedEmojiTool = forcedSingle.ir.tools.find((t) => t.name === 'mcp__bulk__tool_0')
    expect(compactedEmojiTool?.description).toBeDefined()
    expect(compactedEmojiTool!.description!.isWellFormed()).toBe(true)
    expect(compactedEmojiTool!.description!.endsWith('\u2026')).toBe(true)
    expect(Array.from(compactedEmojiTool!.description!).length).toBeLessThanOrEqual(160)

    const forcedAllowed = guardOutboundIrToolCatalog(
      {
        ...makeIrWithTools(rawTools),
        toolChoice: {
          kind: 'allowed_tools',
          names: ['mcp__bulk__tool_130', 'mcp__bulk__tool_134'],
          mode: 'any'
        }
      },
      meta,
      { warn }
    )
    const allowedNames = new Set(forcedAllowed.ir.tools.map((t) => t.name))
    expect(allowedNames.has('mcp__bulk__tool_130')).toBe(true)
    expect(allowedNames.has('mcp__bulk__tool_134')).toBe(true)
    expect(allowedNames.has('read_file')).toBe(true)
  })

  it('includes hasControlledBrowser tools in compact-mode tool count notice inside prepareDirectTurnLoopState', async () => {
    const store = {
      listProviders: async () => ({
        providers: [makeCloudProvider(200_000)],
        routeGroups: [],
        recoveredFromBackup: false
      })
    }
    const noticesWithoutBrowser: string[] = []
    const noticesWithBrowser: string[] = []
    const baseInput = {
      agent: 'pelago-direct' as const,
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn' as const, turnItemId: 'turn-browser-count' },
      selection: { providerId: 'cloud-anth', modelId: 'claude-sonnet-4-6' },
      policyVerified: true,
      systemPrompts: ['System prompt'],
      history: [],
      userParts: [{ kind: 'text' as const, text: 'Hello' }],
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr: vi.fn(), store } as never,
      signal: new AbortController().signal,
      mcpTools: makeMcpTools(25)
    }

    const withoutBrowser = await prepareDirectTurnLoopState(
      {
        ...baseInput,
        sessionId: 'sess-w0-01-no-browser',
        hasControlledBrowser: false,
        emitNotice: (text) => noticesWithoutBrowser.push(text)
      },
      4
    )
    const withBrowser = await prepareDirectTurnLoopState(
      {
        ...baseInput,
        sessionId: 'sess-w0-01-with-browser',
        hasControlledBrowser: true,
        emitNotice: (text) => noticesWithBrowser.push(text)
      },
      4
    )
    expect(withoutBrowser.ok).toBe(true)
    expect(withBrowser.ok).toBe(true)
    if (withoutBrowser.ok && withBrowser.ok) {
      const countWithout = withoutBrowser.state.compactToolController!.totalAuthorizedToolCount
      const countWith = withBrowser.state.compactToolController!.totalAuthorizedToolCount
      expect(countWith).toBeGreaterThan(countWithout)
      expect(noticesWithBrowser.some((n) => n.includes(`(${countWith} tools available)`))).toBe(true)
    }
  })
})
