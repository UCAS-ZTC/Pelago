// End-to-end tests for Pelago Direct empty-answer detection, single auto-nudge, visible failure,
// usage accumulation across both calls, and exclusions.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  closeHostModelFabricService,
  getHostModelFabricService
} from '../model-fabric/model-fabric-host-singleton'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { buildStreamEndEvent } from '../model-fabric/model-fabric-sse-usage'
import { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  const userData = makeTempDir('pelago-direct-empty-')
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

async function seedMockProvider() {
  const svc = getHostModelFabricService()
  await svc.store.upsertProvider({
    id: 'mock-openai',
    label: 'Mock OpenAI',
    presetId: 'openai',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    models: [{ id: 'gpt-4.1', enabled: true }]
  })
  await svc.store.addProviderKey('mock-openai', {
    label: 'primary',
    secret: ['sk', 'test', 'empty', '1234'].join('-'),
    enabled: true
  })
  return svc
}

type FakeStep = {
  thinking?: string
  text?: string
  toolCalls?: { id: string; name: string; argsJson: string }[]
  usage?: { inputTokens: number; outputTokens: number }
  onStart?: () => void
}

function mockSteps(svc: Awaited<ReturnType<typeof seedMockProvider>>, steps: FakeStep[]) {
  const seenRequests: ModelFabricIrRequest[] = []
  let idx = 0
  vi.spyOn(svc, 'streamIr').mockImplementation(async (_meta, req) => {
    seenRequests.push(req)
    const step = steps[idx++] ?? { text: '' }
    step.onStart?.()
    const usage = {
      inputTokens: step.usage?.inputTokens ?? 100,
      outputTokens: step.usage?.outputTokens ?? 25,
      cacheReadTokens: 0,
      cacheCreationTokens: 0
    }
    return {
      providerId: 'mock-openai',
      modelId: 'gpt-4.1',
      protocol: 'openai-chat',
      events: (async function* () {
        if (step.thinking !== undefined) {
          yield { kind: 'block_start' as const, blockKey: 'r0', blockKind: 'thinking' as const }
          yield { kind: 'block_delta' as const, blockKey: 'r0', deltaType: 'thinking' as const, text: step.thinking }
          yield { kind: 'block_stop' as const, blockKey: 'r0' }
        }
        if (step.text !== undefined) {
          yield { kind: 'block_start' as const, blockKey: 't0', blockKind: 'text' as const }
          yield { kind: 'block_delta' as const, blockKey: 't0', deltaType: 'text' as const, text: step.text }
          yield { kind: 'block_stop' as const, blockKey: 't0' }
        }
        for (const call of step.toolCalls ?? []) {
          yield { kind: 'block_start' as const, blockKey: call.id, blockKind: 'tool_call' as const, callId: call.id, name: call.name }
          yield { kind: 'block_delta' as const, blockKey: call.id, deltaType: 'tool_args' as const, text: call.argsJson }
          yield { kind: 'block_stop' as const, blockKey: call.id }
        }
        yield buildStreamEndEvent(step.toolCalls?.length ? 'tool_use' : 'end_turn', usage)
      })(),
      getUsage: () => usage
    }
  })
  return { seenRequests }
}

function makeSink(onItem?: (itemId: string, body: unknown) => void) {
  let seq = 0
  return {
    appendItem: vi.fn((identity: unknown, body: unknown) => {
      seq += 1
      const id =
        typeof identity === 'object' && identity !== null && 'clientMessageId' in identity
          ? String((identity as { clientMessageId: string }).clientMessageId)
          : `item-${seq}`
      onItem?.(id, body)
    }),
    bindLiveText: vi.fn(),
    publishLiveText: vi.fn(),
    setContextUsage: vi.fn(),
    publish: vi.fn()
  } as never
}

describe('Pelago Direct empty-answer guard', () => {
  it.each([
    ['pure reasoning', { thinking: 'Reasoning without answer...' }],
    ['newline only', { thinking: 'Thought...', text: '\n' }],
    ['zero-width only', { text: '\u200B\uFEFF ' }]
  ] as const)('%s nudges once and fails visibly when still empty, summing usage for both calls', async (_label, firstStep) => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-pd-empty-ws-')
    const { seenRequests } = mockSteps(svc, [
      { ...firstStep, usage: { inputTokens: 120, outputTokens: 40 } },
      { text: '\u200B', usage: { inputTokens: 150, outputTokens: 10 } }
    ])
    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-empty',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-empty' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Summarize' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(res.outcome).toBe('failed')
    expect(res.errorMessage).toMatch(/^reasoning_only_empty_response:/)
    expect(seenRequests).toHaveLength(2)
    expect(res.usage).toEqual({
      inputTokens: 270,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheCreationTokens: 0
    })
  })

  it('nudges once after empty tool follow-up, succeeds on answer with honest usage, and accepts body after tool', async () => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-pd-tool-ws-')
    writeFileSync(join(ws, 'note.txt'), 'hello', 'utf8')

    // Tool then empty -> nudged -> answered
    const r1Mock = mockSteps(svc, [
      { text: 'Checking.', toolCalls: [{ id: 'c1', name: 'read_file', argsJson: JSON.stringify({ path: 'note.txt' }) }], usage: { inputTokens: 100, outputTokens: 20 } },
      { thinking: 'Done thinking', text: '\n', usage: { inputTokens: 140, outputTokens: 30 } },
      { text: 'The file says hello.', usage: { inputTokens: 180, outputTokens: 15 } }
    ])
    const r1 = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-tool-nudge',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-1' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Read note.txt' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(r1.outcome).toBe('completed')
    expect(r1Mock.seenRequests).toHaveLength(3)
    const nudgeReqText = JSON.stringify(r1Mock.seenRequests[2]?.messages.at(-1))
    expect(nudgeReqText).toContain('without redoing completed steps')
    expect(r1.usage.inputTokens).toBe(420)
    expect(r1.usage.outputTokens).toBe(65)

    // Tool then visible body -> 2 calls, no nudge
    const r2Mock = mockSteps(svc, [
      { toolCalls: [{ id: 'c2', name: 'read_file', argsJson: JSON.stringify({ path: 'note.txt' }) }] },
      { text: 'Done: hello.' }
    ])
    const r2 = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-tool-body',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-2' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Read note.txt' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(r2.outcome).toBe('completed')
    expect(r2Mock.seenRequests).toHaveLength(2)
  })

  it('nudges once and fails visibly on denied approval when still empty, while leaving interrupted, pending approval, running background job, question card, and silent wake alone', async () => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-pd-excl-ws-')

    // Interrupted
    const ac = new AbortController()
    const intMock = mockSteps(svc, [{ text: '', onStart: () => ac.abort() }])
    const rInt = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-int',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-int' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Run' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: ac.signal
    })
    expect(rInt.outcome).toBe('interrupted')
    expect(intMock.seenRequests).toHaveLength(1)

    // Denied approval followed by silence -> nudges ONCE; if still empty -> fails visibly!
    const denyPrompts = new PelagoDirectPromptRegistry()
    const denyMock = mockSteps(svc, [
      { toolCalls: [{ id: 'c-deny', name: 'run_shell', argsJson: JSON.stringify({ command: 'echo hi' }) }] },
      { text: '' },
      { text: '' }
    ])
    const rDeny = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-deny',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-deny' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Run echo' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: denyPrompts,
      sink: makeSink((_id, body) => {
        if (typeof body === 'object' && body !== null && (body as { kind?: string }).kind === 'approval') {
          queueMicrotask(() => {
            const keys = Array.from(
              (denyPrompts as unknown as { requestByItemId: Map<string, string> }).requestByItemId.keys()
            )
            const itemId = keys[0]
            if (itemId) {
              void denyPrompts.resolveByItemId(
                itemId,
                { kind: 'option', optionId: 'reject_once' },
                async () => true
              )
            }
          })
        }
      }),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(rDeny.outcome).toBe('failed')
    expect(rDeny.errorMessage).toMatch(/^reasoning_only_empty_response:/)
    expect(denyMock.seenRequests).toHaveLength(3)

    // Execution governance denial (execGate.kind === 'deny') followed by silence -> nudges ONCE and fails if still empty.
    const execDenyMock = mockSteps(svc, [
      { toolCalls: [{ id: 'c-exec-deny', name: 'run_shell', argsJson: JSON.stringify({ command: 'echo hi' }) }] },
      { text: '' },
      { text: '' }
    ])
    const rExecDeny = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-exec-deny',
      botId: 'bot-paused',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-exec-deny' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Run echo under governance' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      pelagoDirectCollab: {
        readGovernancePolicy: async () => 'approval',
        executionGovernance: { isBotActive: () => false }
      } as never,
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(rExecDeny.outcome).toBe('failed')
    expect(rExecDeny.errorMessage).toMatch(/^reasoning_only_empty_response:/)
    expect(execDenyMock.seenRequests).toHaveLength(3)

    // Still-open/pending approval card -> NOT an empty answer.
    const openPrompts = new PelagoDirectPromptRegistry()
    vi.spyOn(openPrompts, 'hasPending').mockReturnValue(true)
    const openMock = mockSteps(svc, [{ text: '' }])
    const rOpen = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-open-approval',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-open' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Wait for approval' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: openPrompts,
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(rOpen.outcome).toBe('completed')
    expect(openMock.seenRequests).toHaveLength(1)

    // Background command running
    const bgJobs = new PelagoDirectBackgroundJobRegistry('sess-pd-bg')
    vi.spyOn(bgJobs, 'listJobs').mockReturnValue([
      {
        jobId: 'bg-1',
        toolName: 'run_shell',
        label: 'npm run dev',
        status: 'running',
        startedAt: Date.now()
      } as never
    ])
    const bgMock = mockSteps(svc, [{ text: '' }])
    const rBg = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-bg',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-bg' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Wait for bg' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      backgroundJobs: bgJobs,
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(rBg.outcome).toBe('completed')
    expect(bgMock.seenRequests).toHaveLength(1)

    // Ending with question card
    const qPrompts = new PelagoDirectPromptRegistry()
    const qMock = mockSteps(svc, [
      {
        toolCalls: [
          {
            id: 'c-q',
            name: 'ask_user_question',
            argsJson: JSON.stringify({ question: 'Which option?', options: [{ label: 'A' }, { label: 'B' }] })
          }
        ]
      },
      { text: '' }
    ])
    const rQ = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-q',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-q' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Help me choose' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: qPrompts,
      sink: makeSink((_id, body) => {
        if (typeof body === 'object' && body !== null && (body as { kind?: string }).kind === 'question') {
          queueMicrotask(() => {
            const keys = Array.from(
              (qPrompts as unknown as { requestByItemId: Map<string, string> }).requestByItemId.keys()
            )
            const itemId = keys[0]
            if (itemId) {
              void qPrompts.resolveByItemId(
                itemId,
                { kind: 'answers', answers: [{ questionId: 'q1', optionIds: ['opt-1'] }] },
                async () => true
              )
            }
          })
        }
      }),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(rQ.outcome).toBe('completed')
    expect(qMock.seenRequests).toHaveLength(2)

    // Silent wake (look-around / reply-only)
    const silentMock = mockSteps(svc, [{ text: '' }])
    const rSilent = await runPelagoDirectTurnLoop({
      sessionId: 'sess-pd-silent',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-silent' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Look around' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: 'look-around',
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: svc,
      signal: new AbortController().signal
    })
    expect(rSilent.outcome).toBe('completed')
    expect(silentMock.seenRequests).toHaveLength(1)
  })
})
