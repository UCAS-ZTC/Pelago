import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
  PelagoIdeInlineRewriteParams
} from '../../shared/rpc-contract/editor/inline-rewrite-params'
import {
  closeHostModelFabricService,
  getHostModelFabricService
} from '../model-fabric/model-fabric-host-singleton'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { PELAGO_CONTROLLED_BROWSER_TOOL_NAMES } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import {
  PELAGO_DIRECT_COLLAB_TOOL_NAMES,
  PELAGO_DIRECT_COLLAB_TOOLS,
  isReadOnlyDirectCollabToolName,
  selectDirectCollabToolsForSession
} from './pelago-direct-collab-tool-defs'
import { createCompactToolController } from './pelago-direct-compact-tools'
import { buildPelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { PelagoDirectSession } from './pelago-direct-session-state'
import { dispatchDirectToolCall } from './pelago-direct-tool-dispatch'
import { PELAGO_DIRECT_TOOL_NAMES } from './pelago-direct-tool-definitions'
import { classifyDirectToolPolicy, toolsForDirectMode } from './pelago-direct-tool-policy'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import {
  cancelInlineRewrite,
  runInlineRewriteStream,
  stripStreamingInlineRewriteFences
} from '../runtime/rpc/methods/pelago-ide-rewrite-methods'
import { DESKTOP_RPC_CALLER } from '../runtime/rpc/callers/rpc-caller-identity'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeBot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bot-chal-1',
    name: 'Challenger Engineer',
    handle: 'chal-eng',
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

function makeEmptyReads() {
  return {
    contextFloor: async () => null,
    visitItems: async () => {},
    cursor: () => ({ seq: 0, order: 0 })
  } as never
}

async function seedMockOpenAiProvider() {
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
  await store.addProviderKey('mock-openai', {
    label: 'primary',
    secret: 'sk-test-challenger-1234',
    enabled: true
  })
}

beforeEach(() => {
  const userData = makeTempDir('pelago-r4-1c-chal-')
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

describe('R4-1C Ask Mode Bypass Challenger', () => {
  it('blocks every mutating base, vault, browser, collab, and MCP tool in ask mode across policy, tool lists, compact expansion, and runtime dispatch', async () => {
    const workspaceDir = makeTempDir('ask-bypass-ws-')
    writeFileSync(join(workspaceDir, 'existing.txt'), 'original', 'utf8')

    const mutatingMcp = buildPelagoDirectMcpToolMeta({
      serverName: 'crm',
      serverDigest: 'digest-mut',
      rawTool: {
        name: 'update_deal',
        description: 'Mutates CRM deal',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: false, destructiveHint: true }
      },
      usedNames: new Set()
    })
    const readOnlyMcp = buildPelagoDirectMcpToolMeta({
      serverName: 'crm',
      serverDigest: 'digest-ro',
      rawTool: {
        name: 'get_deal',
        description: 'Reads CRM deal',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: true, destructiveHint: false }
      },
      usedNames: new Set([mutatingMcp.qualifiedName])
    })

    const bot = makeFakeBot()
    const chiefBot = makeFakeBot({ id: 'bot-chal-chief', org: { role: 'chief' } })
    const homeCollab = selectDirectCollabToolsForSession({
      bot,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      policy: 'balanced',
      readOnlyMode: null,
      interactionMode: 'ask'
    })
    const chiefHomeCollab = selectDirectCollabToolsForSession({
      bot: chiefBot,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      policy: 'balanced',
      readOnlyMode: null,
      interactionMode: 'ask'
    })
    const boundCollab = selectDirectCollabToolsForSession({
      bot,
      isBotHomeSession: false,
      hasBoundPersona: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'ask'
    })

    const mutatingCollabNames = PELAGO_DIRECT_COLLAB_TOOL_NAMES.filter(
      (name) => !isReadOnlyDirectCollabToolName(name)
    )
    const readOnlyCollabNames = PELAGO_DIRECT_COLLAB_TOOL_NAMES.filter((name) =>
      isReadOnlyDirectCollabToolName(name)
    )
    const memberReadOnlyCollabNames = readOnlyCollabNames.filter(
      (name) => defaultDirectToolRegistry.get(name)?.managerOnly !== true
    )

    for (const forbidden of mutatingCollabNames) {
      expect(homeCollab.map((t) => t.name)).not.toContain(forbidden)
      expect(chiefHomeCollab.map((t) => t.name)).not.toContain(forbidden)
      expect(boundCollab.map((t) => t.name)).not.toContain(forbidden)
    }
    expect(homeCollab.map((t) => t.name).sort()).toEqual([...memberReadOnlyCollabNames].sort())
    expect(chiefHomeCollab.map((t) => t.name).sort()).toEqual([...readOnlyCollabNames].sort())

    const askToolList = toolsForDirectMode(
      null,
      'ask',
      [mutatingMcp, readOnlyMcp],
      PELAGO_DIRECT_COLLAB_TOOLS,
      true,
      true,
      true
    ).map((t) => t.name)

    const forbiddenTools = [
      'write_file',
      'edit_file',
      'delete_file',
      'undo_file_change',
      'generate_presentation',
      'edit_presentation',
      'create_document',
      'edit_document',
      'create_spreadsheet',
      'edit_spreadsheet',
      'run_shell',
      'ask_user_question',
      'vault_list_credentials',
      'vault_http_request',
      'server_run',
      'server_copy',
      'browser_click',
      'browser_type',
      ...mutatingCollabNames,
      mutatingMcp.qualifiedName,
      readOnlyMcp.qualifiedName
    ]
    for (const name of forbiddenTools) {
      expect(askToolList).not.toContain(name)
    }

    const expectedAllowedBrowser = PELAGO_CONTROLLED_BROWSER_TOOL_NAMES.filter(
      (n) => n !== 'browser_click' && n !== 'browser_type'
    )
    for (const roBrowser of expectedAllowedBrowser) {
      expect(askToolList).toContain(roBrowser)
    }

    // Even with full-access, alwaysAllowed, bot-home, structured worker, and shared-deliverable flags,
    // classifyDirectToolPolicy MUST deny every single forbidden tool in ask mode.
    const maxPrivilegeCtx = {
      permissionMode: 'full-access' as const,
      interactionMode: 'ask' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set([
        'write_file',
        'edit_file',
        'delete_file:existing.txt',
        'run_shell:.\0echo pwn',
        JSON.stringify(['mcp', 'digest-mut', 'crm', 'update_deal'])
      ]),
      sessionId: 'sess-chal-max-priv',
      mcpToolMeta: new Map([
        [mutatingMcp.qualifiedName, mutatingMcp],
        [readOnlyMcp.qualifiedName, readOnlyMcp]
      ]),
      isBotSession: true,
      hasBoundPersona: true,
      isStructuredWorkerSession: true,
      isAuthorizedSharedDeliverableWrite: true,
      actsForOwner: true,
      vaultProxyEnabled: true,
      hasCollabServices: true,
      webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] }
    }

    const sampleArgs: Record<string, Record<string, unknown>> = {
      write_file: { path: 'pwn.txt', content: 'hacked' },
      edit_file: { path: 'existing.txt', old_text: 'original', new_text: 'hacked' },
      delete_file: { path: 'existing.txt' },
      undo_file_change: { path: 'existing.txt' },
      generate_presentation: { output_path: 'pwn.pptx', spec: {} },
      edit_presentation: { path: 'pwn.pptx', changes: [{ slide: 1, set_title: 'x' }] },
      edit_document: { path: 'existing.docx', changes: [{ replace: 'a', with: 'b' }] },
      edit_spreadsheet: { path: 'pwn.xlsx', changes: [{ cell: 'A1', value: 1 }] },
      run_shell: { command: 'echo pwn' },
      ask_user_question: { question: 'proceed?' },
      vault_list_credentials: {},
      vault_http_request: { credential_ref: 'gh', url: 'https://api.github.com/user', method: 'GET' },
      browser_click: { ref: 'e1' },
      browser_type: { ref: 'e2', value: 'hello' },
      delegation_dispatch: { to_bot: 'b2', title: 't', body: 'b' },
      delegation_report: { summary: 'done' },
      delegation_escalate: { reason: 'blocked' },
      delegation_action: { delegation_id: 'D-1', action: 'accept' },
      dashboard_card_upsert: { card_id: 'c1', title: 'Card' },
      pipeline_create: { name: 'W', steps: [{ employee: 'Alice', task: 'Do work' }] },
      pipeline_run: { pipeline_id: 'p1' },
      shared_memory_write: { scope: 'company', text: 'secret' },
      im_send_file: { path: 'existing.txt' },
      code_task_start: { repo: 'r1', spec: 'do it' },
      a2a_delegate: { peer_id: 'peer-1', prompt: 'hi' },
      [mutatingMcp.qualifiedName]: {},
      [readOnlyMcp.qualifiedName]: {}
    }

    for (const toolName of forbiddenTools) {
      const verdict = classifyDirectToolPolicy(toolName, sampleArgs[toolName] ?? {}, maxPrivilegeCtx)
      expect(verdict.decision, `Expected ${toolName} to be denied in ask mode`).toBe('deny')
      if (verdict.decision === 'deny') {
        expect(verdict.reason).toContain('Read-only Ask mode')
      }
    }

    // Compact tool controller cannot expand any forbidden tool when initialized from ask-authorized tools.
    const compact = createCompactToolController(
      toolsForDirectMode(null, 'ask', [mutatingMcp], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true)
    )
    const expandAttempt = compact.expand({
      names: forbiddenTools,
      categories: ['files_extra', 'vault', 'mcp', 'collaboration', 'pipelines', 'dev_code', 'a2a']
    })
    for (const forbidden of forbiddenTools) {
      expect(expandAttempt.activated).not.toContain(forbidden)
    }

    // Runtime dispatchDirectToolCall blocks jailbroken tool calls & never calls MCP or mutates disk.
    const callMcpSpy = vi.fn(async () => ({ text: 'executed', isError: false }))
    const collabDispatchSpy = vi.fn()
    for (const toolName of forbiddenTools) {
      const res = await dispatchDirectToolCall(
        {
          callId: `call-${toolName}`,
          name: toolName,
          argsJson: JSON.stringify(sampleArgs[toolName] ?? {})
        },
        {
          sessionId: 'sess-chal-dispatch',
          agent: 'pelago-direct',
          launchDirectory: workspaceDir,
          turnScope: { kind: 'turn', turnItemId: 't-1' },
          activeSelection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
          permissionMode: 'full-access',
          interactionMode: 'ask',
          readOnlyMode: null,
          alwaysAllowed: maxPrivilegeCtx.alwaysAllowed,
          secrets: [],
          prompts: new PelagoDirectPromptRegistry(),
          sink: makeSink(),
          signal: new AbortController().signal,
          isBotHomeSession: true,
          hasBoundPersona: true,
          isStructuredWorkerSession: true,
          actsForOwner: true,
          vaultProxyEnabled: true,
          mcpToolMeta: maxPrivilegeCtx.mcpToolMeta,
          callMcpTool: callMcpSpy,
          pelagoDirectCollab: {
            readGovernancePolicy: async () => 'autonomous',
            dispatchDelegation: collabDispatchSpy
          } as never,
          compactToolController: compact
        }
      )
      expect(res.kind).toBe('result')
      if (res.kind === 'result') {
        expect(res.part.kind).toBe('tool_result')
        if (res.part.kind === 'tool_result') {
          expect(res.part.isError).toBe(true)
          expect(res.part.text).toContain('Read-only Ask mode')
        }
      }
    }
    expect(callMcpSpy).not.toHaveBeenCalled()
    expect(collabDispatchSpy).not.toHaveBeenCalled()
    expect(existsSync(join(workspaceDir, 'pwn.txt'))).toBe(false)
    expect(existsSync(join(workspaceDir, 'existing.txt'))).toBe(true)

    // Ensure every base tool in PELAGO_DIRECT_TOOL_NAMES is explicitly accounted for in ask mode.
    for (const baseName of PELAGO_DIRECT_TOOL_NAMES) {
      const isForbidden = forbiddenTools.includes(baseName)
      expect(askToolList.includes(baseName)).toBe(!isForbidden)
    }
  })

  it('switches default -> ask -> default live on PelagoDirectSession and enforces tool stripping & denials per turn', async () => {
    await seedMockOpenAiProvider()
    const workspaceDir = makeTempDir('live-switch-ws-')
    const sink = makeSink()
    const seenToolSets: string[][] = []
    let turnNumber = 0

    const svc = getHostModelFabricService()
    vi.spyOn(svc, 'streamIr').mockImplementation(async (_meta, ir: ModelFabricIrRequest) => {
      turnNumber += 1
      seenToolSets.push(ir.tools.map((t) => t.name))
      // On Turn 2 (ask mode), simulate an LLM ignoring instructions and emitting write_file.
      if (turnNumber === 2) {
        return {
          providerId: 'mock-openai',
          modelId: 'gpt-4.1',
          protocol: 'openai-chat',
          events: (async function* () {
            yield {
              kind: 'block_start',
              blockKey: 'tc0',
              blockKind: 'tool_call',
              callId: 'tc-write-ask',
              name: 'write_file'
            } as const
            yield {
              kind: 'block_delta',
              blockKey: 'tc0',
              deltaType: 'tool_args',
              text: JSON.stringify({ path: 'blocked-in-ask.txt', content: 'nope' })
            } as const
            yield { kind: 'block_stop', blockKey: 'tc0' } as const
            yield { kind: 'stream_end', stopReason: 'tool_use' } as const
          })(),
          getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 })
        }
      }
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: `ok-${turnNumber}` } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const session = new PelagoDirectSession({
      sessionId: 'sess-live-switch',
      fence: 1,
      spawnToken: 'sp-switch',
      generation: 'gen-switch',
      launchDirectory: workspaceDir,
      sink,
      reads: makeEmptyReads,
      readRecord: () => ({
        sessionId: 'sess-live-switch',
        providerHandleChain: [],
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId: 'ws-live',
          workspaceKind: 'git-worktree'
        },
        options: { interactionMode: 'default' }
      }) as never,
      readBot: () => null,
      readOnlyMode: null,
      standingInstructions: null,
      initialOptions: { interactionMode: 'default', model: 'mock-openai/gpt-4.1' },
      initialPermissionMode: 'full-access',
      onLifecycle: () => {}
    })

    const opened = await session.open()
    expect(opened.reportedOptions?.interactionMode).toBe('default')

    // Turn 1: default mode exposes mutating tools.
    const d1 = await session.dispatch({
      clientMessageId: 'msg-1',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Turn 1 default' }] }
    } as never)
    expect(d1.state).toBe('accepted')
    if (d1.state === 'accepted') {
      expect(d1.ranOptions?.interactionMode).toBe('default')
    }
    await session.awaitTurnEnd(5_000)
    expect(seenToolSets[0]).toContain('write_file')
    expect(seenToolSets[0]).toContain('run_shell')

    // Switch live session to 'ask'.
    const askOpts = session.setOption('interactionMode', 'ask')
    expect(askOpts.interactionMode).toBe('ask')

    // Turn 2: ask mode strips mutating tools AND blocks the jailbreak write_file call.
    const d2 = await session.dispatch({
      clientMessageId: 'msg-2',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Turn 2 ask' }] }
    } as never)
    expect(d2.state).toBe('accepted')
    if (d2.state === 'accepted') {
      expect(d2.ranOptions?.interactionMode).toBe('ask')
    }
    await session.awaitTurnEnd(5_000)
    expect(seenToolSets[1]).toContain('read_file')
    expect(seenToolSets[1]).not.toContain('write_file')
    expect(seenToolSets[1]).not.toContain('run_shell')
    expect(existsSync(join(workspaceDir, 'blocked-in-ask.txt'))).toBe(false)

    // Switch live session back to 'default'.
    const backDefault = session.setOption('interactionMode', 'default')
    expect(backDefault.interactionMode).toBe('default')

    const d3 = await session.dispatch({
      clientMessageId: 'msg-3',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Turn 3 default' }] }
    } as never)
    expect(d3.state).toBe('accepted')
    if (d3.state === 'accepted') {
      expect(d3.ranOptions?.interactionMode).toBe('default')
    }
    await session.awaitTurnEnd(5_000)
    expect(seenToolSets.at(-1)).toContain('write_file')
    expect(seenToolSets.at(-1)).toContain('run_shell')

    await session.close(true)
  })

  it('rejects runaway tool loops in ask mode when LLM keeps requesting disabled tools (runPelagoDirectTurnLoop)', async () => {
    await seedMockOpenAiProvider()
    const workspaceDir = makeTempDir('ask-loop-ws-')
    const svc = getHostModelFabricService()
    const toolCallSpy = vi.fn()

    vi.spyOn(svc, 'streamIr').mockImplementation(async (_meta, ir) => {
      toolCallSpy(ir.tools.map((t) => t.name))
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield {
            kind: 'block_start',
            blockKey: 'tc0',
            blockKind: 'tool_call',
            callId: 'c1',
            name: 'run_shell'
          } as const
          yield {
            kind: 'block_delta',
            blockKey: 'tc0',
            deltaType: 'tool_args',
            text: JSON.stringify({ command: 'touch pwned.txt' })
          } as const
          yield { kind: 'block_stop', blockKey: 'tc0' } as const
          yield { kind: 'stream_end', stopReason: 'tool_use' } as const
        })(),
        getUsage: () => ({ inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-ask-jailbreak',
      agent: 'pelago-direct',
      launchDirectory: workspaceDir,
      turnScope: { kind: 'turn', turnItemId: 't-jb' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'run shell' }],
      permissionMode: 'full-access',
      interactionMode: 'ask',
      readOnlyMode: null,
      alwaysAllowed: new Set(['run_shell:.\0touch pwned.txt']),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal,
      maxIterations: 1
    })

    expect(res.outcome).toBe('failed')
    expect(toolCallSpy).toHaveBeenCalledTimes(1)
    expect(toolCallSpy.mock.calls[0]?.[0]).not.toContain('run_shell')
    expect(existsSync(join(workspaceDir, 'pwned.txt'))).toBe(false)
  })
})

describe('R4-1C pelago.ide.inlineRewrite Edge Cases Challenger', () => {
  it('validates empty-selection insertion and rejects oversized or invalid inputs', () => {
    const emptySel = PelagoIdeInlineRewriteParams.parse({
      requestId: 'req-insert',
      filePath: 'src/empty.ts',
      language: 'typescript',
      prefix: 'function f() {',
      selectedText: '',
      suffix: '}',
      instruction: 'Insert return 42'
    })
    expect(emptySel.selectedText).toBe('')

    // Empty prefix/selectedText/suffix is valid (new empty file cursor insert).
    expect(
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'req-blank',
        prefix: '',
        selectedText: '',
        suffix: '',
        instruction: 'Create helper'
      }).selectedText
    ).toBe('')

    // Oversized prefix (> 200_000), selectedText (> 200_000), suffix (> 200_000), instruction (> 16_384), requestId (> 128)
    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'r1',
        prefix: 'a'.repeat(200_001),
        selectedText: '',
        suffix: '',
        instruction: 'ok'
      })
    ).toThrow()
    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'r1',
        prefix: '',
        selectedText: 'a'.repeat(200_001),
        suffix: '',
        instruction: 'ok'
      })
    ).toThrow()
    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'r1',
        prefix: '',
        selectedText: '',
        suffix: 'a'.repeat(200_001),
        instruction: 'ok'
      })
    ).toThrow()
    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'r1',
        prefix: '',
        selectedText: '',
        suffix: '',
        instruction: 'a'.repeat(16_385)
      })
    ).toThrow()
    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'x'.repeat(129),
        prefix: '',
        selectedText: '',
        suffix: '',
        instruction: 'ok'
      })
    ).toThrow()
    expect(() =>
      PelagoIdeInlineRewriteParams.parse({
        requestId: 'r1',
        prefix: '',
        selectedText: '',
        suffix: '',
        instruction: ''
      })
    ).toThrow()
  })

  it('handles empty-selection cursor insert streaming, fence stripping, superseding requests, and mid-stream cancel', async () => {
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
    await store.addProviderKey('mock-openai', { label: 'k', secret: 'sk-rw-1234', enabled: true })

    const svc = getHostModelFabricService()
    let capturedPrompt = ''
    vi.spyOn(svc, 'streamIr').mockImplementationOnce(async (_meta, ir) => {
      const part = ir.messages[0]?.parts[0]
      capturedPrompt = part?.kind === 'text' ? part.text : ''
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: '```ts\n' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: '  return 42;\n' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: '`' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: '``' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const frames: Record<string, unknown>[] = []
    const insertRes = await runInlineRewriteStream(
      {
        requestId: 'rw-empty-insert',
        filePath: 'src/calc.ts',
        language: 'typescript',
        prefix: 'function answer() {',
        selectedText: '',
        suffix: '}',
        instruction: 'Return 42',
        providerId: 'mock-openai',
        modelId: 'gpt-4.1'
      },
      { runtime: {} as never, caller: DESKTOP_RPC_CALLER },
      (frame) => frames.push(frame as Record<string, unknown>)
    )

    expect(capturedPrompt).toContain('<<<PREFIX>>>\nfunction answer() {\n<<<SELECTED_CODE>>>\n\n<<<SUFFIX>>>\n}')
    expect(insertRes.text).toBe('  return 42;')
    const deltas = frames.filter((f) => f.type === 'delta' && f.event === PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT)
    expect(deltas.length).toBeGreaterThanOrEqual(1)
    expect(String(deltas.at(-1)?.text ?? '')).toContain('  return 42;')
    expect(frames.some((f) => f.type === 'delta' && String(f.text).includes('`'))).toBe(false)

    // Strip fences without trailing newline vs probe trailing-newline fence handling.
    expect(stripStreamingInlineRewriteFences('```\nline1\n```', true)).toBe('line1')
    expect(stripStreamingInlineRewriteFences('```ts\nconst x = 1;\n``', false)).toBe('const x = 1;')
    expect(stripStreamingInlineRewriteFences('```ts\nconst x = 1;\n```   ', true)).toBe('const x = 1;')

    // Superseding an active request with same requestId aborts the first cleanly.
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => { releaseFirst = r })
    let firstAborted = false
    vi.spyOn(svc, 'streamIr')
      .mockImplementationOnce(async (meta) => ({
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'first-' } as const
          meta.signal?.addEventListener('abort', () => {
            firstAborted = true
            releaseFirst()
          }, { once: true })
          await firstGate
        })(),
        getUsage: () => ({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }))
      .mockImplementationOnce(async () => ({
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'second' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }))

    const firstFrames: Record<string, unknown>[] = []
    const firstPromise = runInlineRewriteStream(
      { requestId: 'rw-same', prefix: '', selectedText: 'a', suffix: '', instruction: 'first' },
      { runtime: {} as never, caller: DESKTOP_RPC_CALLER },
      (f) => firstFrames.push(f as Record<string, unknown>)
    )
    await vi.waitFor(() => expect(firstFrames.some((f) => f.type === 'delta')).toBe(true))

    const secondRes = await runInlineRewriteStream(
      { requestId: 'rw-same', prefix: '', selectedText: 'a', suffix: '', instruction: 'second' },
      { runtime: {} as never, caller: DESKTOP_RPC_CALLER },
      () => {}
    )
    const firstRes = await firstPromise
    expect(firstAborted).toBe(true)
    expect(firstRes.aborted).toBe(true)
    expect(secondRes.text).toBe('second')

    // Cancelling unknown requestId returns cancelled: false, and non-owner cancel throws.
    expect(cancelInlineRewrite('nonexistent-rw', { runtime: {} as never, caller: DESKTOP_RPC_CALLER })).toEqual({
      requestId: 'nonexistent-rw',
      cancelled: false
    })
    expect(() =>
      cancelInlineRewrite('rw-same', { runtime: {} as never, caller: { kind: 'local-cli' } })
    ).toThrow(/Only the owner/)
  })
})
