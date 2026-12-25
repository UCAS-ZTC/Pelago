import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  agentSessionInteractionCommand,
  isAgentSessionInteractionMode,
  structuredAgentSessionInteractionDescriptor
} from '../../shared/agent-session/options/permissions/agent-session-interaction-mode'
import {
  AgentSessionExecutionOptionsSchema,
  readAgentSessionExecutionOptions
} from '../../shared/agent-session/options/protocol/agent-session-execution-options'
import { createStructuredAgentSessionOptionState } from '../../shared/agent-session/options/structured-agent-session-options'
import {
  PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD,
  PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
  PELAGO_IDE_INLINE_REWRITE_METHOD,
  PelagoIdeInlineRewriteCancelParams,
  PelagoIdeInlineRewriteParams
} from '../../shared/rpc-contract/editor/inline-rewrite-params'
import { closeHostModelFabricService, getHostModelFabricService } from '../model-fabric/model-fabric-host-singleton'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { createPelagoDirectModelCatalogProbe } from './pelago-direct-model-catalog'
import { buildPelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import {
  PELAGO_DIRECT_COLLAB_TOOLS,
  selectDirectCollabToolsForSession
} from './pelago-direct-collab-tool-defs'
import {
  applyPelagoDirectOption,
  resolveAndSyncDirectDispatchOptions
} from './pelago-direct-session-options'
import { PelagoDirectSession } from './pelago-direct-session-state'
import { executePelagoDirectSessionTurn } from './pelago-direct-session-turn'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { classifyDirectToolPolicy, toolsForDirectMode } from './pelago-direct-tool-policy'
import { classifyBrowserDirectToolPolicy } from './pelago-direct-browser-policy'
import { classifyWebAndVaultDirectToolPolicy } from './pelago-direct-vault-policy'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import {
  cancelInlineRewrite,
  runInlineRewriteStream,
  stripStreamingInlineRewriteFences
} from '../runtime/rpc/methods/pelago-ide-rewrite-methods'
import { DEFAULT_LAZY_RPC_METHOD_GROUPS } from '../runtime/rpc/methods/lazy-rpc-method-groups'
import { ALL_RPC_METHODS } from '../runtime/rpc/methods/rpc-method-registry'
import { DESKTOP_RPC_CALLER } from '../runtime/rpc/callers/rpc-caller-identity'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeBot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bot-1',
    name: 'Engineer',
    handle: 'engineer',
    agent: 'pelago-direct',
    enabled: true,
    paused: false,
    role: 'employee',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  } as never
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
  } as never
}

beforeEach(() => {
  const userData = makeTempDir('pelago-r4-1c-')
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  closeHostModelFabricService()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R4-1C M1C-1 · Ask Mode Read-Only Enforcement', () => {
  it('extends interactionMode protocol schemas, descriptor choices, and /ask command', () => {
    expect(AgentSessionExecutionOptionsSchema.parse({ interactionMode: 'ask' })).toEqual({
      interactionMode: 'ask'
    })
    expect(readAgentSessionExecutionOptions({ interactionMode: 'ask' })).toEqual({
      interactionMode: 'ask'
    })
    expect(readAgentSessionExecutionOptions({ interactionMode: 'invalid' })).toBeNull()
    expect(isAgentSessionInteractionMode('ask')).toBe(true)
    expect(isAgentSessionInteractionMode('plan')).toBe(true)
    expect(isAgentSessionInteractionMode('default')).toBe(true)
    expect(agentSessionInteractionCommand('pelago-direct', '/ask')).toBe('ask')

    const state = createStructuredAgentSessionOptionState('pelago-direct')
    state.interactionModeSupported = true
    state.record.values.interactionMode = { value: 'ask', source: 'dispatched' }
    const descriptor = structuredAgentSessionInteractionDescriptor(state)
    expect(descriptor?.kind.type).toBe('select')
    if (descriptor?.kind.type === 'select') {
      expect(descriptor.kind.currentValue).toBe('ask')
      expect(descriptor.kind.choices.map((c) => c.value)).toEqual(['default', 'plan', 'ask'])
    }
  })

  it('preserves ask mode in resolveAndSyncDirectDispatchOptions and supports mid-session switching', () => {
    const selected = new Map<string, string>([['interactionMode', 'ask']])
    const sel = { providerId: 'openai', modelId: 'gpt-4.1' }

    expect(resolveAndSyncDirectDispatchOptions(selected, sel).interactionMode).toBe('ask')
    expect(selected.get('interactionMode')).toBe('ask')

    applyPelagoDirectOption(selected, 'interactionMode', 'default')
    expect(resolveAndSyncDirectDispatchOptions(selected, sel).interactionMode).toBe('default')

    applyPelagoDirectOption(selected, 'interactionMode', 'plan')
    expect(resolveAndSyncDirectDispatchOptions(selected, sel).interactionMode).toBe('plan')

    applyPelagoDirectOption(selected, 'interactionMode', 'ask')
    expect(resolveAndSyncDirectDispatchOptions(selected, sel).interactionMode).toBe('ask')

    // Saved record fallback preserves 'ask' when selected lacks an entry.
    const fresh = new Map<string, string>()
    expect(resolveAndSyncDirectDispatchOptions(fresh, sel, undefined, 'ask').interactionMode).toBe(
      'ask'
    )
    expect(fresh.get('interactionMode')).toBe('ask')
  })

  it('switches interactionMode live on PelagoDirectSession and keeps it across open()', async () => {
    const workspaceDir = makeTempDir('pelago-direct-ws-')
    const sink = makeSink()
    const session = new PelagoDirectSession({
      sessionId: 'sess-ask-1',
      fence: 1,
      spawnToken: 'sp-1',
      generation: 'gen-1',
      launchDirectory: workspaceDir,
      sink,
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async () => {},
        cursor: () => ({ seq: 0, order: 0 })
      }) as never,
      readRecord: () => null,
      readBot: () => null,
      readOnlyMode: null,
      standingInstructions: null,
      initialOptions: { interactionMode: 'ask' },
      onLifecycle: () => {}
    })

    const opened = await session.open()
    expect(opened.reportedOptions?.interactionMode).toBe('ask')

    const next = session.setOption('interactionMode', 'default')
    expect(next.interactionMode).toBe('default')
    const backToAsk = session.setOption('interactionMode', 'ask')
    expect(backToAsk.interactionMode).toBe('ask')
  })

  it('physically strips all mutating, shell, vault, and MCP tools in ask mode and denies them fail-closed', () => {
    const mcpMeta = buildPelagoDirectMcpToolMeta({
      serverName: 'crm',
      serverDigest: 'digest-1',
      rawTool: {
        name: 'update_deal',
        description: 'Mutates CRM deal',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: false, destructiveHint: true }
      },
      usedNames: new Set()
    })

    const askTools = toolsForDirectMode(
      null,
      'ask',
      [mcpMeta],
      PELAGO_DIRECT_COLLAB_TOOLS,
      true,
      true,
      true
    ).map((t) => t.name)

    expect(askTools).toContain('read_file')
    expect(askTools).toContain('list_files')
    expect(askTools).toContain('grep')
    expect(askTools).toContain('extract_grounded')
    expect(askTools).toContain('web_search')
    expect(askTools).toContain('web_fetch')
    expect(askTools).toContain('browser_open')
    expect(askTools).toContain('browser_snapshot')
    expect(askTools).toContain('browser_scroll')
    expect(askTools).toContain('browser_screenshot')
    expect(askTools).toContain('delegation_list')
    expect(askTools).toContain('shared_memory_read')
    expect(askTools).toContain('a2a_list_peers')

    for (const forbidden of [
      'write_file',
      'edit_file',
      'delete_file',
      'run_shell',
      'ask_user_question',
      'vault_list_credentials',
      'vault_http_request',
      'browser_click',
      'browser_type',
      'delegation_dispatch',
      'shared_memory_write',
      'im_send_file',
      'code_task_start',
      'a2a_delegate',
      mcpMeta.qualifiedName
    ]) {
      expect(askTools).not.toContain(forbidden)
    }

    const baseCtx = {
      permissionMode: 'full-access' as const,
      interactionMode: 'ask' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set([
        'write_file',
        'edit_file',
        'delete_file:foo.ts',
        'run_shell:.\0rm -rf .'
      ]),
      sessionId: 'sess-ask-deny',
      mcpToolMeta: new Map([[mcpMeta.qualifiedName, mcpMeta]]),
      isBotSession: true,
      hasBoundPersona: true,
      actsForOwner: true,
      vaultProxyEnabled: true,
      hasCollabServices: true
    }

    for (const [toolName, toolArgs] of [
      ['write_file', { path: 'a.txt', content: 'x' }],
      ['edit_file', { path: 'a.txt', old_text: 'a', new_text: 'b' }],
      ['delete_file', { path: 'a.txt' }],
      ['run_shell', { command: 'echo hi' }],
      ['vault_list_credentials', {}],
      ['vault_http_request', { credential_ref: 'gh', url: 'https://api.github.com/user' }],
      ['browser_click', { ref: 'e1' }],
      ['browser_type', { ref: 'e2', value: 'hi' }],
      ['delegation_dispatch', { to_bot: 'b', title: 't', body: 'b' }],
      ['shared_memory_write', { key: 'k', value: 'v' }],
      ['im_send_file', { path: 'a.txt' }],
      ['code_task_start', { title: 't', prompt: 'p' }],
      ['a2a_delegate', { peer_id: 'p1', prompt: 'hi' }],
      [mcpMeta.qualifiedName, {}]
    ] as const) {
      const verdict = classifyDirectToolPolicy(toolName, toolArgs as Record<string, unknown>, baseCtx)
      expect(verdict.decision).toBe('deny')
      if (verdict.decision === 'deny') {
        expect(verdict.reason).toContain('Read-only Ask mode')
      }
    }

    expect(classifyDirectToolPolicy('read_file', { path: 'a.txt' }, baseCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('web_search', { query: 'ts' }, baseCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('browser_snapshot', {}, baseCtx).decision).toBe('allow')
    expect(classifyDirectToolPolicy('delegation_list', {}, baseCtx).decision).toBe('allow')

    // Defense-in-depth: sub-policy classifiers deny mutating/vault calls directly in ask mode.
    expect(
      classifyWebAndVaultDirectToolPolicy(
        'vault_list_credentials',
        {},
        { ...baseCtx, vaultProxyEnabled: true }
      )?.decision
    ).toBe('deny')
    expect(
      classifyWebAndVaultDirectToolPolicy(
        'vault_http_request',
        { credential_ref: 'gh', url: 'https://api.github.com/user' },
        { ...baseCtx, vaultProxyEnabled: true }
      )?.decision
    ).toBe('deny')
    expect(classifyBrowserDirectToolPolicy('browser_click', { ref: 'e1' }, baseCtx)?.decision).toBe(
      'deny'
    )
    expect(
      classifyBrowserDirectToolPolicy('browser_type', { ref: 'e2', value: 'x' }, baseCtx)?.decision
    ).toBe('deny')
    expect(
      classifyBrowserDirectToolPolicy('browser_snapshot', {}, baseCtx)?.decision
    ).toBe('allow')
  })

  it('strips mutating collab tools in selectDirectCollabToolsForSession and hides MCP in turn execution', async () => {
    const bot = makeFakeBot()
    const askHomeCollab = selectDirectCollabToolsForSession({
      bot,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      policy: 'balanced',
      readOnlyMode: null,
      interactionMode: 'ask'
    }).map((t) => t.name)
    expect(askHomeCollab).toContain('delegation_list')
    expect(askHomeCollab).toContain('shared_memory_read')
    expect(askHomeCollab).not.toContain('delegation_dispatch')
    expect(askHomeCollab).not.toContain('shared_memory_write')
    expect(askHomeCollab).not.toContain('im_send_file')
    expect(askHomeCollab).not.toContain('code_task_start')

    const askBoundCollab = selectDirectCollabToolsForSession({
      bot,
      isBotHomeSession: false,
      hasBoundPersona: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'ask'
    }).map((t) => t.name)
    expect(askBoundCollab).toContain('workspace_list')
    expect(askBoundCollab).toContain('a2a_list_peers')
    expect(askBoundCollab).not.toContain('code_task_start')
    expect(askBoundCollab).not.toContain('a2a_delegate')

    const store = getHostModelFabricProviderStore()
    await store.upsertProvider({
      id: 'mock-openai',
      label: 'Mock OpenAI',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-4.1', enabled: true }]
    })
    await store.addProviderKey('mock-openai', { label: 'k', secret: 'sk-test-key-1234', enabled: true })

    const capturedTools: string[][] = []
    const svc = getHostModelFabricService()
    vi.spyOn(svc, 'streamIr').mockImplementation(async (_meta, ir: ModelFabricIrRequest) => {
      capturedTools.push(ir.tools.map((t) => t.name))
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Read-only answer.' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const mcpMeta = buildPelagoDirectMcpToolMeta({
      serverName: 'crm',
      serverDigest: 'digest-1',
      rawTool: {
        name: 'update_deal',
        description: 'Mutates CRM deal',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: false, destructiveHint: true }
      },
      usedNames: new Set()
    })

    const workspaceDir = makeTempDir('pelago-ask-turn-')
    const sink = makeSink()
    const controller = new AbortController()
    await executePelagoDirectSessionTurn({
      sessionId: 'sess-ask-turn',
      fence: 1,
      spawnToken: 'sp-1',
      launchDirectory: workspaceDir,
      sink,
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async () => {},
        cursor: () => ({ seq: 0, order: 0 })
      }) as never,
      prompts: new PelagoDirectPromptRegistry(),
      alwaysAllowed: new Set(),
      readOnlyMode: null,
      standingInstructions: null,
      permissionChoice: 'full-access',
      turnId: 'turn-1',
      turnIdentity: { provider: 'pelago-direct', sessionId: 'sess-ask-turn', recordId: 'turn-1' } as never,
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      userItemId: 'u-1',
      startedAt: 1_700_000_000_000,
      requestedAt: 1_700_000_000_000,
      text: 'Summarize the project',
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicit: true,
      interactionMode: 'ask',
      skipIds: new Set(['u-1']),
      bot: null,
      mcpBridge: {
        prepareForTurn: async () => ({
          tools: [mcpMeta],
          metaByName: new Map([[mcpMeta.qualifiedName, mcpMeta]]),
          failedServers: [],
          extraSecrets: []
        }),
        endTurn: () => {}
      } as never,
      isEnded: () => false,
      controller,
      onDone: () => {}
    })

    expect(capturedTools).toHaveLength(1)
    expect(capturedTools[0]).toContain('read_file')
    expect(capturedTools[0]).not.toContain('write_file')
    expect(capturedTools[0]).not.toContain('run_shell')
    expect(capturedTools[0]).not.toContain(mcpMeta.qualifiedName)

    // Also verify runPelagoDirectTurnLoop directly strips mutating tools in ask mode.
    const loopResult = await runPelagoDirectTurnLoop({
      sessionId: 'sess-ask-loop',
      agent: 'pelago-direct',
      launchDirectory: workspaceDir,
      turnScope: { kind: 'turn', turnItemId: 't-loop' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['test'],
      history: [],
      userParts: [{ kind: 'text', text: 'hi' }],
      permissionMode: 'full-access',
      interactionMode: 'ask',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal,
      mcpTools: [mcpMeta]
    })
    expect(loopResult.outcome).toBe('completed')
    expect(capturedTools[1]).not.toContain('write_file')
    expect(capturedTools[1]).not.toContain(mcpMeta.qualifiedName)
  })
})

describe('R4-1C M1C-1 · Inline AI Rewrite Streaming RPC', () => {
  it('validates schemas and registers pelago.ide.inlineRewrite* in lazy/main registries', () => {
    expect(
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'req-1',
        filePath: 'src/index.ts',
        language: 'typescript',
        prefix: 'const a = 1\n',
        selectedText: '',
        suffix: '\nexport { a }',
        instruction: 'Add helper b'
      })
    ).toMatchObject({ requestId: 'req-1', instruction: 'Add helper b' })

    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'req-1',
        prefix: '',
        selectedText: '',
        suffix: '',
        instruction: ''
      })
    ).toThrow()

    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'req-ws',
        prefix: '',
        selectedText: '',
        suffix: '',
        instruction: '   \t\n  '
      })
    ).toThrow(/Instruction cannot be empty/)

    expect(PelagoIdeInlineRewriteCancelParams.parse({ requestId: 'req-1' })).toEqual({
      requestId: 'req-1'
    })

    const group = DEFAULT_LAZY_RPC_METHOD_GROUPS.find((g) =>
      g.matches(PELAGO_IDE_INLINE_REWRITE_METHOD)
    )
    expect(group).toBeDefined()
    expect(group?.streamingNames).toContain(PELAGO_IDE_INLINE_REWRITE_METHOD)
    expect(ALL_RPC_METHODS.some((m) => m.name === PELAGO_IDE_INLINE_REWRITE_METHOD)).toBe(true)
    expect(ALL_RPC_METHODS.some((m) => m.name === PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD)).toBe(
      true
    )

    // Catalog probe stays healthy alongside Model Routing Center setup.
    expect(typeof createPelagoDirectModelCatalogProbe).toBe('function')
  })

  it('strips markdown code fences cleanly during streaming and finalization', () => {
    expect(stripStreamingInlineRewriteFences('```ts\nconst x = 1', false)).toBe('const x = 1')
    expect(stripStreamingInlineRewriteFences('```ts\nconst x = 1\n', false)).toBe('const x = 1')
    expect(stripStreamingInlineRewriteFences('```typescript\nconst x = 1\n```', true)).toBe(
      'const x = 1'
    )
    expect(stripStreamingInlineRewriteFences('```typescript\nconst x = 1\n```\n', true)).toBe(
      'const x = 1'
    )
    expect(stripStreamingInlineRewriteFences('```ts\nconst x = 1\n```  \r\n', true)).toBe(
      'const x = 1'
    )
    expect(stripStreamingInlineRewriteFences('  const x = 1\n  return x', true)).toBe(
      '  const x = 1\n  return x'
    )
    expect(stripStreamingInlineRewriteFences('```ts', false)).toBe('')
    // Preserve outer fences when rewriting Markdown files.
    expect(stripStreamingInlineRewriteFences('```ts\nconst x = 1\n```\n', true, 'markdown')).toBe(
      '```ts\nconst x = 1\n```\n'
    )
    expect(stripStreamingInlineRewriteFences('```bash\necho hi\n```', false, 'md')).toBe(
      '```bash\necho hi\n```'
    )
  })

  it('streams incremental deltas with fence stripping and supports cancellation via AbortController', async () => {
    const store = getHostModelFabricProviderStore()
    await store.upsertProvider({
      id: 'mock-anthropic',
      label: 'Mock Anthropic',
      presetId: 'anthropic',
      protocol: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      authHeaderMode: 'x-api-key',
      enabled: true,
      models: [{ id: 'claude-sonnet-4', enabled: true }]
    })
    await store.addProviderKey('mock-anthropic', {
      label: 'k',
      secret: 'sk-ant-test-1234',
      enabled: true
    })

    const svc = getHostModelFabricService()
    vi.spyOn(svc, 'streamIr').mockImplementation(async (meta, _ir) => {
      expect(meta.routingSource).toBe('pelago-ide-inline-rewrite')
      return {
        providerId: 'mock-anthropic',
        modelId: 'claude-sonnet-4',
        protocol: 'anthropic-messages',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: '```ts\n' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'const x = 2;\n' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'return x;\n```' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 50, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const emitted: Record<string, unknown>[] = []
    const res = await runInlineRewriteStream(
      {
        requestId: 'rw-1',
        filePath: 'src/a.ts',
        language: 'typescript',
        prefix: '',
        selectedText: 'const x = 1;\nreturn x;',
        suffix: '',
        instruction: 'Change 1 to 2',
        providerId: 'mock-anthropic',
        modelId: 'claude-sonnet-4'
      },
      { runtime: {} as never, caller: DESKTOP_RPC_CALLER },
      (frame) => emitted.push(frame as Record<string, unknown>)
    )

    expect(res).toEqual({
      requestId: 'rw-1',
      text: 'const x = 2;\nreturn x;',
      modelId: 'claude-sonnet-4',
      providerId: 'mock-anthropic'
    })
    const deltas = emitted.filter((f) => f.type === 'delta')
    expect(deltas.length).toBeGreaterThanOrEqual(2)
    expect(deltas[0]?.event).toBe(PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT)
    expect(deltas.map((d) => d.delta).join('')).toBe('const x = 2;\nreturn x;')
    expect(emitted.at(-1)).toMatchObject({ type: 'done', requestId: 'rw-1', text: 'const x = 2;\nreturn x;' })

    // Verify cancellation aborts in-flight stream cleanly.
    let resolveGate!: () => void
    const gate = new Promise<void>((r) => {
      resolveGate = r
    })
    vi.spyOn(svc, 'streamIr').mockImplementationOnce(async (meta) => ({
      providerId: 'mock-anthropic',
      modelId: 'claude-sonnet-4',
      protocol: 'anthropic-messages',
      events: (async function* () {
        yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'partial' } as const
        meta.signal?.addEventListener('abort', () => resolveGate(), { once: true })
        await gate
        if (meta.signal?.aborted) {
          throw new Error('aborted')
        }
        yield { kind: 'stream_end', stopReason: 'end_turn' } as const
      })(),
      getUsage: () => ({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }))

    const cancelEmitted: Record<string, unknown>[] = []
    const pending = runInlineRewriteStream(
      {
        requestId: 'rw-cancel',
        prefix: '',
        selectedText: 'a',
        suffix: '',
        instruction: 'rewrite'
      },
      { runtime: {} as never, caller: DESKTOP_RPC_CALLER },
      (frame) => cancelEmitted.push(frame as Record<string, unknown>)
    )

    await vi.waitFor(() => {
      expect(cancelEmitted.some((f) => f.type === 'delta')).toBe(true)
    })
    expect(cancelInlineRewrite('rw-cancel', { runtime: {} as never, caller: DESKTOP_RPC_CALLER })).toEqual({
      requestId: 'rw-cancel',
      cancelled: true
    })
    const cancelledRes = await pending
    expect(cancelledRes.aborted).toBe(true)
    expect(cancelledRes.text).toBe('partial')
    expect(cancelEmitted.at(-1)).toMatchObject({ type: 'done', requestId: 'rw-cancel', aborted: true })

    // Non-owner callers are rejected.
    await expect(
      runInlineRewriteStream(
        { requestId: 'rw-unauth', prefix: '', selectedText: 'a', suffix: '', instruction: 'x' },
        { runtime: {} as never, caller: { kind: 'local-cli' } },
        () => {}
      )
    ).rejects.toThrow(/Only the owner/)
  })

  it('R1-47: respects global default model (pelagoDefaultModelFabric) and route groups when providerId/modelId are omitted', async () => {
    const store = getHostModelFabricProviderStore()
    await store.upsertProvider({
      id: 'prov-first',
      label: 'First Expensive Provider',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-expensive', enabled: true }]
    })
    await store.addProviderKey('prov-first', { label: 'k1', secret: 'sk-first-key-1234', enabled: true })

    await store.upsertProvider({
      id: 'prov-default',
      label: 'Configured Default Provider',
      presetId: 'deepseek',
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'deepseek-chat', enabled: true }]
    })
    await store.addProviderKey('prov-default', { label: 'k2', secret: 'sk-default-key-5678', enabled: true })

    await store.upsertRouteGroup({
      id: 'grp-default',
      label: 'Fast Default Group',
      strategy: 'order',
      enabled: true,
      targets: [{ providerId: 'prov-default', modelId: 'deepseek-chat' }]
    })

    const svc = getHostModelFabricService()
    const seenSelections: { providerId: string; modelId: string }[] = []
    vi.spyOn(svc, 'streamIr').mockImplementation(async (meta) => {
      seenSelections.push({ providerId: meta.selection.providerId, modelId: meta.selection.modelId })
      return {
        providerId: meta.selection.providerId,
        modelId: meta.selection.modelId,
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'const ok = true' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    // 1) Direct global default model beats catalog-first provider.
    const ctxDirect = {
      caller: DESKTOP_RPC_CALLER,
      runtime: {
        requireStore: () => ({
          getSettings: () => ({
            pelagoDefaultModelFabric: { providerId: 'prov-default', modelId: 'deepseek-chat' }
          })
        })
      }
    } as never
    const res1 = await runInlineRewriteStream(
      { requestId: 'rw-def-1', prefix: '', selectedText: 'const ok = false', suffix: '', instruction: 'flip' },
      ctxDirect,
      () => {}
    )
    expect(res1.providerId).toBe('prov-default')
    expect(res1.modelId).toBe('deepseek-chat')

    // 2) Route group configured as global default model resolves cleanly too.
    const ctxGroup = {
      caller: DESKTOP_RPC_CALLER,
      runtime: {
        requireStore: () => ({
          getSettings: () => ({
            pelagoDefaultModelFabric: { providerId: 'pelago-group', modelId: 'grp-default' }
          })
        })
      }
    } as never
    const res2 = await runInlineRewriteStream(
      { requestId: 'rw-def-2', prefix: '', selectedText: 'const ok = false', suffix: '', instruction: 'flip' },
      ctxGroup,
      () => {}
    )
    expect(res2.providerId).toBe('pelago-group')
    expect(res2.modelId).toBe('grp-default')
    expect(seenSelections).toEqual([
      { providerId: 'prov-default', modelId: 'deepseek-chat' },
      { providerId: 'pelago-group', modelId: 'grp-default' }
    ])
  })
})
