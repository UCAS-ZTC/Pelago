// Comprehensive unit tests for W1-02: Schema-aware tool repair, scrubbed session overflow store,
// monotonic compact tools + seamless direct invocation, and dual-point supportsVision fail-closed gate.
import { mkdtemp, readFile, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { setHostControlledBrowserBridge, type ControlledBrowserHostBridge } from './pelago-direct-browser-port'
import { createCompactToolController, ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { journalItemsToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import {
  buildScrubbedLlmToolTextWithOverflow,
  pruneOverflowStore,
  readSessionOverflowFile,
  resolveSessionOverflowReadPath,
  spillScrubbedToolOverflow
} from './pelago-direct-overflow-store'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { parseAndRepairDirectToolArgsJson } from './pelago-direct-tool-args-repair'
import { PELAGO_DIRECT_TOOLS } from './pelago-direct-tool-definitions'
import { makeDirectToolResultWithOverflow } from './pelago-direct-tool-dispatch-helpers'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import {
  healDirectToolCall,
  isHighRiskToolParameter,
  repairDirectToolArgsAgainstSchema,
  resolveDirectToolName
} from './pelago-direct-tool-schema-repair'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import {
  downgradeIrMessagesForVisionCapability,
  gateToolResultImagesForVision,
  isModelEntryConfirmedVision,
  resolveDirectModelSupportsVision,
  visionToolBlockReason
} from './pelago-direct-vision-gate'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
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

function makeMockBrowserBridge(): ControlledBrowserHostBridge {
  const fakePng = Buffer.alloc(64, 0x42).toString('base64')
  return {
    executeAction: vi.fn(async () => ({
      ok: true as const,
      currentUrl: 'https://docs.example.com',
      pageTitle: 'Docs',
      text: 'Captured screenshot',
      image: { mediaType: 'image/png' as const, data: fakePng, width: 800, height: 600 }
    })),
    peekTarget: vi.fn(() => ({
      hasOpenPage: true,
      currentUrl: 'https://docs.example.com',
      pageTitle: 'Docs',
      challengeDetected: false,
      element: null
    })),
    closeSession: vi.fn(async () => undefined),
    destroyAll: vi.fn(async () => undefined),
    getStatus: vi.fn(async () => ({
      available: true,
      partitionName: 'pelago-bot-browser',
      signedInDomainCount: 0,
      signedInDomains: [],
      activeBotPages: 0,
      loginWindowOpen: false
    })),
    openOwnerLoginWindow: vi.fn(async () => ({ ok: true, openedUrl: 'https://docs.example.com', alreadyOpen: false })),
    clearSession: vi.fn(async () => ({ ok: true, clearedDomains: 0, closedBotPages: 0 }))
  }
}

afterEach(() => {
  setHostControlledBrowserBridge(null)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W1-02: Schema-aware tool-call self-healing & security redlines', () => {
  it('repairs tool names, argument aliases/casing/typos, safe scalar coercions, and Windows backslashes', () => {
    expect(resolveDirectToolName('ReadFile', PELAGO_DIRECT_TOOLS)).toBe('read_file')
    expect(resolveDirectToolName('default_api:edit_file', PELAGO_DIRECT_TOOLS)).toBe('edit_file')
    expect(resolveDirectToolName('read_flie', PELAGO_DIRECT_TOOLS)).toBe('read_file')
    expect(resolveDirectToolName('str_replace', PELAGO_DIRECT_TOOLS)).toBe('edit_file')

    // Safe non-destructive key alias/casing + scalar coercion ("10" -> 10, "true" -> true)
    const healedRead = healDirectToolCall(
      {
        name: 'ReadFile',
        argsJson: '{"path": "src/index.ts", "startLine": "10", "end_line": "25", "hashline": "true"}'
      },
      PELAGO_DIRECT_TOOLS
    )
    expect(healedRead.name).toBe('read_file')
    expect(healedRead.args).toEqual({
      path: 'src/index.ts',
      start_line: 10,
      end_line: 25,
      hashline: true
    })

    // extract_grounded safe scalar coercion & camelCase key repair
    const healedExtract = healDirectToolCall(
      {
        name: 'extract_grounded',
        argsJson: '{"file_path": "report.pdf", "strictGrounding": "true", "passes": "2"}'
      },
      PELAGO_DIRECT_TOOLS
    )
    expect(healedExtract.args).toEqual({
      file_path: 'report.pdf',
      strict_grounding: true,
      passes: 2
    })

    // Edit aliases + typo
    const healedEdit = healDirectToolCall(
      {
        name: 'EditFile',
        argsJson: '{"path": "a.ts", "old_string": "foo", "new_string": "bar", "replaceAll": "false"}'
      },
      PELAGO_DIRECT_TOOLS
    )
    expect(healedEdit.name).toBe('edit_file')
    expect(healedEdit.args).toEqual({
      path: 'a.ts',
      old_text: 'foo',
      new_text: 'bar',
      replace_all: false
    })

    // Windows backslash JSON unescape protection (single backslashes including \U, \n, \t)
    const winJson = '{"path": "C:\\Users\\admin\\new\\test\\app.ts"}'
      .replaceAll('\\\\', '\\')
    const parsedWin = parseAndRepairDirectToolArgsJson(winJson)
    expect(parsedWin.ok).toBe(true)
    if (parsedWin.ok) {
      expect(parsedWin.value.path).toBe('C:\\Users\\admin\\new\\test\\app.ts')
      expect(parsedWin.repaired).toBe(true)
    }

    // Regex backslashes inside JSON strings are preserved rather than dropped
    const regexJson = '{"pattern": "\\d+\\s+\\w+", "regex": "true"}'.replaceAll('\\\\', '\\')
    const healedGrep = healDirectToolCall({ name: 'grep', argsJson: regexJson }, PELAGO_DIRECT_TOOLS)
    expect(healedGrep.args).toEqual({ pattern: '\\d+\\s+\\w+', regex: true })
  })

  // A model wrote this three times in a row; the owner's question waited 20 seconds for it.
  it('takes a list apart that swallowed the fields behind it, but never gives a risky field a value', () => {
    const schema = {
      type: 'object',
      properties: {
        question: { type: 'string' },
        header: { type: 'string' },
        options: { type: 'array' },
        command: { type: 'string' }
      },
      required: ['question']
    }
    const options = [{ id: 'a', label: '950 "all in"' }]
    const swallowed = `${JSON.stringify(options)}, "question": "How much?"`
    for (const text of [swallowed, `${swallowed}}`]) {
      const { args } = repairDirectToolArgsAgainstSchema({ header: 'Budget', options: text }, schema)
      expect(args).toEqual({ header: 'Budget', options, question: 'How much?' })
    }
    for (const text of [
      `${JSON.stringify(options)}, "command": "rm -rf /"`,
      `${JSON.stringify(options)}, "header": "Other"`,
      `${JSON.stringify(options)}, "unknown": 1`,
      '[not a list'
    ]) {
      const given = { header: 'Budget', options: text }
      expect(repairDirectToolArgsAgainstSchema(given, schema).args).toEqual(given)
    }
  })

  it('takes a number that brought the comma of the JSON around it along, and nothing that is no number', () => {
    const schema = {
      type: 'object',
      properties: { end_line: { type: 'integer' }, share: { type: 'number' }, note: { type: 'string' } }
    }
    const repair = (args: Record<string, unknown>) => repairDirectToolArgsAgainstSchema(args, schema).args
    expect(repair({ end_line: '253,' })).toEqual({ end_line: 253 })
    expect(repair({ end_line: ' 253 }', share: '0.5,\n' })).toEqual({ end_line: 253, share: 0.5 })
    expect(repair({ end_line: '253, 260', note: '5,' })).toEqual({ end_line: '253, 260', note: '5,' })
  })

  it('SECURITY REDLINE: never auto-guesses, fuzzy-renames, coerces, or auto-fills high-risk parameters', () => {
    for (const p of ['command', 'url', 'delete', 'force', 'overwrite', 'rm']) {
      expect(isHighRiskToolParameter(p)).toBe(true)
    }

    const riskySchema = {
      type: 'object',
      properties: {
        command: { type: 'string' },
        url: { type: 'string' },
        delete: { type: 'boolean' },
        force: { type: 'boolean' },
        overwrite: { type: 'boolean' },
        rm: { type: 'boolean' },
        timeout_ms: { type: 'integer' }
      },
      required: ['command', 'url']
    }

    const res = repairDirectToolArgsAgainstSchema(
      {
        cmd: 'echo danger',
        uri: 'https://evil.example',
        del: true,
        forc: 'true',
        over_write: true,
        force: 'true',
        delete: 'true',
        overwrite: 'true',
        rm: 'true',
        timeout_ms: '5000'
      },
      riskySchema
    )
    // High-risk keys MUST NOT be guessed from aliases/typos or coerced from strings.
    expect(res.args.command).toBeUndefined()
    expect(res.args.url).toBeUndefined()
    expect(res.args.force).toBe('true')
    expect(res.args.delete).toBe('true')
    expect(res.args.overwrite).toBe('true')
    expect(res.args.rm).toBe('true')
    // Safe non-destructive parameter still heals cleanly.
    expect(res.args.timeout_ms).toBe(5000)

    // Destructive tools cannot be fuzzy-guessed via typos and unauthorized tools cannot be resolved.
    const planTools = toolsForDirectMode(null, 'plan')
    expect(resolveDirectToolName('write_file', planTools)).toBeNull()
    expect(resolveDirectToolName('delet_file', PELAGO_DIRECT_TOOLS)).toBeNull()
    expect(resolveDirectToolName('run_shel', PELAGO_DIRECT_TOOLS)).toBeNull()
  })
})

describe('W1-02: Session-isolated scrubbed overflow store', () => {
  it('scrubs secrets BEFORE writing to disk, isolates per session with 0o600, blocks cross-session reads, and enforces TTL pruning', async () => {
    const baseDir = await makeTempDir('pelago-overflow-base-')
    const workspace = await makeTempDir('pelago-overflow-ws-')
    const synthSecret = ['sk', 'live', 'overflowTestSecret99887766'].join('-')
    const pemMark = '-----'
    const synthPem = [
      `${pemMark}BEGIN RSA ${'PRIVATE'} KEY${pemMark}`,
      'MIIEowIBAAKCAQEAtestpayload',
      `${pemMark}END RSA ${'PRIVATE'} KEY${pemMark}`
    ].join('\n')
    const rawHuge = `Header secret=${synthSecret}\n${synthPem}\n${Array.from({ length: 120 }, (_, i) => `row-${i + 1} data payload`).join('\n')}`

    const spilled = await buildScrubbedLlmToolTextWithOverflow({
      sessionId: 'sess-alpha',
      callId: 'call_overflow_1',
      rawText: rawHuge,
      vaultSecrets: [synthSecret],
      maxBytes: 900,
      overflowBaseDir: baseDir
    })
    expect(spilled.spill).not.toBeNull()
    const filePath = spilled.spill!.filePath
    expect(spilled.text).toContain(filePath)
    expect(spilled.text).toContain('read_file')
    expect(spilled.text).not.toContain(synthSecret)
    expect(spilled.text).not.toContain('MIIEowIBAAKCAQEAtestpayload')

    // Verify ZERO raw secrets were written to disk!
    const onDisk = await readFile(filePath, 'utf8')
    expect(onDisk).not.toContain(synthSecret)
    expect(onDisk).not.toContain('MIIEowIBAAKCAQEAtestpayload')
    expect(onDisk).toContain('row-120 data payload')

    if (process.platform !== 'win32') {
      const st = await stat(filePath)
      expect(st.mode & 0o777).toBe(0o600)
    }

    // Same session can read back sliced lines both programmatically and via read_file!
    const slice = await readSessionOverflowFile({
      sessionId: 'sess-alpha',
      filePath,
      overflowBaseDir: baseDir,
      startLine: 5,
      endLine: 7
    })
    expect(slice.text).toContain('row-')

    const viaReadTool = await executeDirectSandboxedTool(
      'read_file',
      { path: filePath, start_line: 1, end_line: 5 },
      { launchDirectory: workspace, sessionId: 'sess-alpha', overflowBaseDir: baseDir }
    )
    expect(viaReadTool.isError).toBe(false)
    expect(viaReadTool.text).not.toContain(synthSecret)

    // Cross-session read MUST fail closed!
    await expect(
      resolveSessionOverflowReadPath('sess-beta', filePath, baseDir)
    ).rejects.toThrow(/cross-session overflow read/i)

    const crossRead = await executeDirectSandboxedTool(
      'read_file',
      { path: filePath },
      { launchDirectory: workspace, sessionId: 'sess-beta', overflowBaseDir: baseDir }
    )
    expect(crossRead.isError).toBe(true)
    expect(crossRead.text).toMatch(/cross-session overflow read/i)

    // Symlink inside overflow dir is rejected
    const ownDir = join(baseDir, spilled.spill!.safeSessionId)
    const outsideFile = join(workspace, 'secret.txt')
    await writeFile(outsideFile, 'do-not-read', 'utf8')
    const linkPath = join(ownDir, 'escape.txt')
    try {
      await symlink(outsideFile, linkPath)
      await expect(resolveSessionOverflowReadPath('sess-alpha', linkPath, baseDir)).rejects.toThrow()
    } catch {
      // Symlink creation may require privilege on some Windows hosts; skip only symlink creation error.
    }

    // End-to-end tool dispatch helper spills oversized tool outputs cleanly
    const dispatched = await makeDirectToolResultWithOverflow(
      { callId: 'call_helper_2', name: 'run_shell', argsJson: '{}' },
      `token=${synthSecret}\n${'x'.repeat(2_000)}`,
      false,
      { sessionId: 'sess-alpha', secrets: [synthSecret], maxToolResultBytes: 800, overflowBaseDir: baseDir }
    )
    expect(dispatched.kind).toBe('result')
    if (dispatched.kind === 'result' && dispatched.part.kind === 'tool_result') {
      expect(dispatched.part.text).not.toContain(synthSecret)
      expect(dispatched.part.text).toContain('Overflow output')
    }

    // TTL cleanup removes expired files and empty session directories
    const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000)
    await utimes(filePath, oldTime, oldTime)
    const fresh = await spillScrubbedToolOverflow({
      sessionId: 'sess-fresh',
      callId: 'call_keep',
      rawText: 'fresh data',
      overflowBaseDir: baseDir
    })
    expect(fresh.spill).not.toBeNull()
    const pruned = await pruneOverflowStore({ overflowBaseDir: baseDir, ttlMs: 12 * 60 * 60 * 1000 })
    expect(pruned.removedFiles).toBeGreaterThanOrEqual(1)
    await expect(readFile(filePath, 'utf8')).rejects.toThrow()
    expect(await readFile(fresh.spill!.filePath, 'utf8')).toBe('fresh data')
  })
})

describe('W1-02: Monotonic tool catalog & seamless direct invocation', () => {
  it('preserves strict append-only prefix ordering & immutable enable_tools schema across expansions', () => {
    const allTools = toolsForDirectMode(null, 'default', [], [], true, true, true)
    const persisted = new Set<string>()
    const ctrl = createCompactToolController(allTools, persisted)

    const t0 = ctrl.getActiveTools()
    expect(t0.some((t) => t.name === ENABLE_TOOLS_TOOL_NAME)).toBe(true)
    const enableSnap0 = JSON.stringify(t0.find((t) => t.name === ENABLE_TOOLS_TOOL_NAME))

    ctrl.expand({ categories: ['web_research'] })
    const t1 = ctrl.getActiveTools()
    expect(t1.length).toBeGreaterThan(t0.length)
    // Every earlier tool (including enable_tools!) is byte-for-byte identical at the exact same index.
    expect(t1.slice(0, t0.length)).toEqual(t0)
    expect(JSON.stringify(t1.find((t) => t.name === ENABLE_TOOLS_TOOL_NAME))).toBe(enableSnap0)

    ctrl.autoActivateIfAuthorized('browser_open')
    const t2 = ctrl.getActiveTools()
    expect(t2.slice(0, t1.length)).toEqual(t1)
    expect(t2.at(-1)?.name).toBe('browser_open')

    // Turn 2 with persistedUnlockedNames restores the exact same monotonic order!
    const ctrl2 = createCompactToolController(allTools, persisted)
    expect(ctrl2.getActiveTools().map((t) => t.name)).toEqual(t2.map((t) => t.name))
  })

  it('seamlessly auto-activates and executes an authorized deferred tool invoked directly in compact mode', async () => {
    const ws = await makeTempDir('pelago-direct-seamless-')
    await writeFile(join(ws, 'target.txt'), 'hello world\nsecond line\n', 'utf8')
    const wireToolsPerIter: string[][] = []
    const toolResultTexts: string[] = []
    let iter = 0

    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      iter += 1
      wireToolsPerIter.push(ir.tools.map((t) => t.name))
      if (iter === 2) {
        const lastMsg = ir.messages.at(-1)
        for (const p of lastMsg?.parts ?? []) {
          if (p.kind === 'tool_result') {
            toolResultTexts.push(p.text)
          }
        }
      }
      return {
        providerId: 'local-ollama',
        modelId: 'qwen2.5:7b',
        protocol: 'openai-chat' as const,
        events: (async function* () {
          if (iter === 1) {
            // Directly invoke `delete_file` (deferred in `files_extra`!) AND alias `ReadFile` on iter 1!
            yield {
              kind: 'block_start' as const,
              blockKey: 'tc0',
              blockKind: 'tool_call' as const,
              callId: 'c_direct_1',
              name: 'ReadFile'
            }
            yield {
              kind: 'block_delta' as const,
              blockKey: 'tc0',
              deltaType: 'tool_args' as const,
              text: '{"path": "target.txt", "startLine": "1", "endLine": "1"}'
            }
            yield { kind: 'block_stop' as const, blockKey: 'tc0' }
            yield {
              kind: 'block_start' as const,
              blockKey: 'tc1',
              blockKind: 'tool_call' as const,
              callId: 'c_direct_2',
              name: 'delete_file'
            }
            yield {
              kind: 'block_delta' as const,
              blockKey: 'tc1',
              deltaType: 'tool_args' as const,
              text: '{"path": "target.txt"}'
            }
            yield { kind: 'block_stop' as const, blockKey: 'tc1' }
            yield { kind: 'stream_end' as const, stopReason: 'tool_use' as const }
            return
          }
          yield { kind: 'block_start' as const, blockKey: 't0', blockKind: 'text' as const }
          yield { kind: 'block_delta' as const, blockKey: 't0', deltaType: 'text' as const, text: 'All done.' }
          yield { kind: 'block_stop' as const, blockKey: 't0' }
          yield { kind: 'stream_end' as const, stopReason: 'end_turn' as const }
        })(),
        getUsage: () => ({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const provider: ModelFabricProvider = {
      id: 'local-ollama',
      label: 'Ollama',
      presetId: 'ollama',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:11434/v1',
      authHeaderMode: 'none',
      enabled: true,
      keys: [],
      models: [{ id: 'qwen2.5:7b', contextWindow: 16_384, supportsTools: true, enabled: true }],
      failover: { cooldownMs: 15_000, maxAttempts: 1 },
      createdAt: 1,
      updatedAt: 1
    }

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-seamless',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-seamless' },
      selection: { providerId: 'local-ollama', modelId: 'qwen2.5:7b' },
      policyVerified: true,
      systemPrompts: ['Base prompt'],
      history: [],
      userParts: [{ kind: 'text', text: 'Read and delete target.txt' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: {
        streamIr,
        store: {
          listProviders: async () => ({ providers: [provider], routeGroups: [], recoveredFromBackup: false })
        } as never
      },
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('completed')
    expect(wireToolsPerIter).toHaveLength(2)
    // delete_file was NOT in iter 1 active wire tools, yet executed seamlessly on iter 1 and appended for iter 2!
    expect(wireToolsPerIter[0]).not.toContain('delete_file')
    expect(wireToolsPerIter[1]).toContain('delete_file')
    expect(wireToolsPerIter[1]!.slice(0, wireToolsPerIter[0]!.length)).toEqual(wireToolsPerIter[0])
    expect(toolResultTexts.join('\n')).toContain('hello world')
    expect(toolResultTexts.join('\n')).toContain('Deleted target.txt')
  })
})

describe('W1-02: Dual-point supportsVision fail-closed gate', () => {
  it('fails closed on text-only and unknown models in browser_screenshot and route groups', async () => {
    setHostControlledBrowserBridge(makeMockBrowserBridge())
    expect(visionToolBlockReason('browser_screenshot', false)).toContain('supportsVision=false')
    expect(visionToolBlockReason('browser_screenshot', undefined)).toContain('fail-closed')
    expect(visionToolBlockReason('browser_screenshot', true)).toBeNull()

    expect(isModelEntryConfirmedVision('deepseek-chat')).toBe(false)
    expect(isModelEntryConfirmedVision('unknown-internal-model')).toBe(false)
    expect(isModelEntryConfirmedVision('custom-vl', { supportsVision: true })).toBe(true)
    expect(isModelEntryConfirmedVision('gpt-4o', { supportsVision: false })).toBe(false)

    // Mixed route group (1 vision + 1 text-only) MUST fail closed!
    const mixedStore = {
      listProviders: async () => ({
        providers: [
          {
            id: 'p1',
            label: 'P1',
            presetId: 'openai' as const,
            protocol: 'openai-chat' as const,
            baseUrl: 'https://api.openai.com/v1',
            authHeaderMode: 'bearer' as const,
            enabled: true,
            keys: [],
            models: [
              { id: 'gpt-4o', supportsVision: true, enabled: true },
              { id: 'deepseek-chat', supportsVision: false, enabled: true }
            ],
            failover: { cooldownMs: 15_000, maxAttempts: 1 },
            createdAt: 1,
            updatedAt: 1
          }
        ],
        routeGroups: [
          {
            id: 'mixed-vis',
            label: 'Mixed',
            strategy: 'order' as const,
            enabled: true,
            targets: [
              { providerId: 'p1', modelId: 'gpt-4o', enabled: true },
              { providerId: 'p1', modelId: 'deepseek-chat', enabled: true }
            ],
            createdAt: 1,
            updatedAt: 1
          }
        ],
        recoveredFromBackup: false
      })
    }
    expect(await resolveDirectModelSupportsVision({ providerId: 'pelago-group', modelId: 'mixed-vis' }, mixedStore)).toBe(false)
    expect(await resolveDirectModelSupportsVision({ providerId: 'p1', modelId: 'gpt-4o' }, mixedStore)).toBe(true)

    // Point 1: browser_screenshot fails closed for both false AND undefined supportsVision!
    for (const supportsVision of [false, undefined]) {
      const shot = await executeDirectSandboxedTool(
        'browser_screenshot',
        {},
        {
          launchDirectory: process.cwd(),
          sessionId: 'sess-vis-gate',
          supportsVision,
          webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] }
        }
      )
      expect(shot.isError).toBe(false)
      expect(shot.images).toBeUndefined()
      expect(shot.text).toMatch(/omitted.*image input/i)
    }

    const gated = gateToolResultImagesForVision(
      { text: 'ok', images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }] },
      false,
      'browser_screenshot'
    )
    expect(gated.images).toBeUndefined()
    expect(gated.text).toContain('Image output omitted')
  })

  it('Point 2: downgrades historical image blocks when switching mid-session to a text-only model so HTTP 400 never happens', async () => {
    const history: ModelFabricIrMessage[] = [
      {
        role: 'user',
        parts: [
          { kind: 'text', text: 'Look at this screenshot' },
          { kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }
        ]
      },
      {
        role: 'assistant',
        parts: [{ kind: 'tool_call', id: 'c1', name: 'browser_screenshot', argsJson: '{}', callKind: 'function' }]
      },
      {
        role: 'user',
        parts: [
          {
            kind: 'tool_result',
            callId: 'c1',
            name: 'browser_screenshot',
            callKind: 'function',
            text: 'Captured page',
            isError: false,
            images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }]
          }
        ]
      },
      { role: 'assistant', parts: [{ kind: 'text', text: 'I see the chart.' }] }
    ]

    // Direct unit check on downgradeIrMessagesForVisionCapability
    const copy: ModelFabricIrMessage[] = structuredClone(history)
    const downgraded = downgradeIrMessagesForVisionCapability(copy, false)
    expect(downgraded.downgradedImages).toBe(2)
    expect(copy.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(false)
    expect(
      copy.some((m) => m.parts.some((p) => p.kind === 'tool_result' && (p.images?.length ?? 0) > 0))
    ).toBe(false)

    // Journal replay supportsVision: false path
    const replayed = journalItemsToIrMessagesWithMeta(
      [
        {
          itemId: 'u1',
          body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Hi' }] }
        }
      ],
      { supportsVision: false }
    )
    expect(replayed.messages).toHaveLength(1)

    // End-to-end turn loop after mid-session switch to text-only DeepSeek model:
    const outboundMessages: ModelFabricIrMessage[] = []
    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      outboundMessages.push(...ir.messages)
      // Simulate strict text-only model crashing with HTTP 400 if ANY image reaches the wire!
      for (const msg of ir.messages) {
        for (const part of msg.parts) {
          if (part.kind === 'image' || (part.kind === 'tool_result' && part.images?.length)) {
            throw Object.assign(new Error('HTTP 400: image_url not supported'), { status: 400 })
          }
        }
      }
      return {
        providerId: 'ds-text',
        modelId: 'deepseek-chat',
        protocol: 'openai-chat' as const,
        events: (async function* () {
          yield { kind: 'block_start' as const, blockKey: 't0', blockKind: 'text' as const }
          yield { kind: 'block_delta' as const, blockKey: 't0', deltaType: 'text' as const, text: 'Answered safely without 400.' }
          yield { kind: 'block_stop' as const, blockKey: 't0' }
          yield { kind: 'stream_end' as const, stopReason: 'end_turn' as const }
        })(),
        getUsage: () => ({ inputTokens: 80, outputTokens: 15, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-switch-text',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 't-switch' },
      selection: { providerId: 'ds-text', modelId: 'deepseek-chat' },
      policyVerified: true,
      systemPrompts: ['System'],
      history,
      userParts: [{ kind: 'text', text: 'Continue with text-only model' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: {
        streamIr,
        store: {
          listProviders: async () => ({
            providers: [
              {
                id: 'ds-text',
                label: 'DeepSeek',
                presetId: 'deepseek',
                protocol: 'openai-chat',
                baseUrl: 'https://api.deepseek.com/v1',
                authHeaderMode: 'bearer',
                enabled: true,
                keys: [],
                models: [{ id: 'deepseek-chat', supportsVision: false, enabled: true }],
                failover: { cooldownMs: 15_000, maxAttempts: 1 },
                createdAt: 1,
                updatedAt: 1
              }
            ],
            routeGroups: [],
            recoveredFromBackup: false
          })
        } as never
      },
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('completed')
    expect(streamIr).toHaveBeenCalledTimes(1)
    expect(outboundMessages.some((m) => m.parts.some((p) => p.kind === 'image'))).toBe(false)
    expect(JSON.stringify(outboundMessages)).toContain('does not support image input')
  })
})
