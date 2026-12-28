import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { closeHostModelFabricService, getHostModelFabricService } from '../model-fabric/model-fabric-host-singleton'
import {
  buildStreamEndEvent,
  UpstreamStreamResetError
} from '../model-fabric/model-fabric-sse-usage'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  const userData = makeTempDir('pelago-r1-24-turn-')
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
    secret: 'sk-test-sse-1234',
    enabled: true
  })
  return svc
}

function makeCapturingSink() {
  const frames: unknown[] = []
  return {
    frames,
    sink: {
      appendItem: vi.fn((_id: unknown, body: unknown) => {
        frames.push(body)
      }),
      bindLiveText: vi.fn(),
      publishLiveText: vi.fn((_id: unknown, text: unknown) => {
        frames.push(text)
      }),
      setContextUsage: vi.fn(),
      publish: vi.fn((frame: unknown) => {
        frames.push(frame)
      })
    } as never
  }
}

describe('[R1-24] Pelago Direct turn loop SSE partial-malformed warning & mid-stream peer reset visibility', () => {
  it('emits visible malformed_sse notice when a partial stream finishes with malformedFrameCount > 0', async () => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-r1-24-ws1-')
    const notices: string[] = []
    const { sink } = makeCapturingSink()

    vi.spyOn(svc, 'streamIr').mockImplementation(async () => ({
      providerId: 'mock-openai',
      modelId: 'gpt-4.1',
      protocol: 'openai-chat',
      events: (async function* () {
        yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Partial answer' } as const
        yield { kind: 'block_stop', blockKey: 't0' } as const
        yield buildStreamEndEvent(
          'end_turn',
          { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 },
          2
        )
      })(),
      getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }))

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-r1-24-malformed',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-mal' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'hello' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      modelFabricService: svc,
      signal: new AbortController().signal,
      emitNotice: (text) => notices.push(text)
    })

    expect(res.outcome).toBe('completed')
    expect(notices.some((n) => n.includes('malformed_sse') && n.includes('2'))).toBe(true)
  })

  it('fails visibly with upstream_stream_reset on mid-stream peer TCP reset while preserving streamed delta', async () => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-r1-24-ws2-')
    const { sink, frames } = makeCapturingSink()

    vi.spyOn(svc, 'streamIr').mockImplementation(async () => ({
      providerId: 'mock-openai',
      modelId: 'gpt-4.1',
      protocol: 'openai-chat',
      events: (async function* () {
        yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Streamed prefix' } as const
        throw new UpstreamStreamResetError('ECONNRESET')
      })(),
      getUsage: () => ({ inputTokens: 8, outputTokens: 3, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }))

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-r1-24-reset',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-rst' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'hello' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      modelFabricService: svc,
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('failed')
    expect(res.errorMessage).toContain('upstream_stream_reset')
    expect(res.errorMessage).toContain('ECONNRESET')
    expect(JSON.stringify(frames)).toContain('Streamed prefix')
  })

  it('asks the model again when the connection drops before any reply, and finishes the turn', async () => {
    const svc = await seedMockProvider()
    const { sink, frames } = makeCapturingSink()
    const notices: string[] = []
    let calls = 0
    vi.spyOn(svc, 'streamIr').mockImplementation(async () => {
      calls += 1
      const dropped = calls === 1
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          if (dropped) {
            throw new UpstreamStreamResetError('ECONNRESET')
          }
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Second try worked.' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield buildStreamEndEvent('end_turn', { inputTokens: 5, outputTokens: 4, cacheReadTokens: 0, cacheCreationTokens: 0 }, 0)
        })(),
        getUsage: () => ({ inputTokens: 5, outputTokens: 4, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-reset-retry',
      agent: 'pelago-direct',
      launchDirectory: makeTempDir('pelago-reset-retry-'),
      turnScope: { kind: 'turn', turnItemId: 't-reset-retry' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'hello' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      modelFabricService: svc,
      signal: new AbortController().signal,
      emitNotice: (text) => notices.push(text)
    })

    expect(calls).toBe(2)
    expect(res.outcome).toBe('completed')
    expect(JSON.stringify(frames)).toContain('Second try worked.')
    expect(notices.some((text) => text.includes('trying again (1/2)'))).toBe(true)
  })

  it('[R2-26] retries once when model produces reasoning-only zero-body completion and recovers on retry 2', async () => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-r2-26-recover-')
    const { sink, frames } = makeCapturingSink()
    let calls = 0

    vi.spyOn(svc, 'streamIr').mockImplementation(async () => {
      calls += 1
      const currentCall = calls
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          if (currentCall === 1) {
            yield { kind: 'block_start', blockKey: 'r0', blockKind: 'thinking' } as const
            yield { kind: 'block_delta', blockKey: 'r0', deltaType: 'thinking', text: 'Let me think carefully...' } as const
            yield { kind: 'block_stop', blockKey: 'r0' } as const
            yield buildStreamEndEvent('end_turn', { inputTokens: 12, outputTokens: 18, cacheReadTokens: 0, cacheCreationTokens: 0 }, 0)
            return
          }
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Final concise answer.' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield buildStreamEndEvent('end_turn', { inputTokens: 15, outputTokens: 6, cacheReadTokens: 0, cacheCreationTokens: 0 }, 0)
        })(),
        getUsage: () => ({ inputTokens: 12, outputTokens: 6, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-r2-26-recover',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-r2-26-ok' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Answer directly.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      modelFabricService: svc,
      signal: new AbortController().signal
    })

    expect(calls).toBe(2)
    expect(res.outcome).toBe('completed')
    expect(JSON.stringify(frames)).toContain('Final concise answer.')
  })

  it('[R2-26] fails with reasoning_only_empty_response when retry also emits zero visible text', async () => {
    const svc = await seedMockProvider()
    const ws = makeTempDir('pelago-r2-26-fail-')
    const { sink } = makeCapturingSink()
    let calls = 0

    vi.spyOn(svc, 'streamIr').mockImplementation(async () => {
      calls += 1
      return {
        providerId: 'mock-openai',
        modelId: 'gpt-4.1',
        protocol: 'openai-chat',
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 'r0', blockKind: 'thinking' } as const
          yield { kind: 'block_delta', blockKey: 'r0', deltaType: 'thinking', text: 'Internal thoughts only' } as const
          yield { kind: 'block_stop', blockKey: 'r0' } as const
          yield buildStreamEndEvent('end_turn', { inputTokens: 10, outputTokens: 12, cacheReadTokens: 0, cacheCreationTokens: 0 }, 0)
        })(),
        getUsage: () => ({ inputTokens: 10, outputTokens: 12, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-r2-26-fail',
      agent: 'pelago-direct',
      launchDirectory: ws,
      turnScope: { kind: 'turn', turnItemId: 't-r2-26-fail' },
      selection: { providerId: 'mock-openai', modelId: 'gpt-4.1' },
      explicitSelection: true,
      systemPrompts: ['system'],
      history: [],
      userParts: [{ kind: 'text', text: 'Answer directly.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      modelFabricService: svc,
      signal: new AbortController().signal
    })

    expect(calls).toBe(2)
    expect(res.outcome).toBe('failed')
    expect(res.errorMessage).toMatch(/^reasoning_only_empty_response:/)
  })
})
