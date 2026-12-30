import { describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import { createTurnLimit, PELAGO_DIRECT_MAX_ITERATIONS } from './pelago-direct-turn-limit'

const sink = () =>
  ({
    appendItem: vi.fn(), bindLiveText: vi.fn(), publishLiveText: vi.fn(), setContextUsage: vi.fn(),
    setActivity: vi.fn(), publish: vi.fn()
  }) as never

/** A model that looks at something in every step; `path` says at what. */
async function run(path: (step: number) => string, answerAt = Infinity) {
  const seen: ModelFabricIrRequest[] = []
  const streamIr = vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
    seen.push(ir)
    const step = seen.length
    return {
      providerId: 'mock',
      modelId: 'm',
      protocol: 'openai-chat' as const,
      events: (async function* () {
        if (step >= answerAt) {
          yield { kind: 'block_start', blockKey: 't', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't', deltaType: 'text', text: 'Done.' } as const
          yield { kind: 'block_stop', blockKey: 't' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
          return
        }
        yield { kind: 'block_start', blockKey: 'c', blockKind: 'tool_call', callId: `call-${step}`, name: 'read_file' } as const
        yield { kind: 'block_delta', blockKey: 'c', deltaType: 'tool_args', text: JSON.stringify({ path: path(step) }) } as const
        yield { kind: 'block_stop', blockKey: 'c' } as const
        yield { kind: 'stream_end', stopReason: 'tool_use' } as const
      })(),
      getUsage: () => ({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }
  })
  const result = await runPelagoDirectTurnLoop({
    sessionId: `limit-${Math.random()}`,
    agent: 'pelago-direct',
    launchDirectory: process.cwd(),
    turnScope: { kind: 'turn', turnItemId: 'turn-limit' },
    selection: { providerId: 'mock', modelId: 'm' },
    policyVerified: true,
    systemPrompts: ['You are Pelago Direct.'],
    history: [],
    userParts: [{ kind: 'text', text: 'Look around' }],
    permissionMode: 'ask',
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    prompts: new PelagoDirectPromptRegistry(),
    sink: sink(),
    modelFabricService: { streamIr },
    signal: new AbortController().signal
  } as never)
  return { result, seen }
}

describe('how long one turn may go on', () => {
  it('lets long work go far beyond thirty steps', async () => {
    const { result } = await run((step) => `missing-${step}.txt`, 60)
    expect(result.outcome).toBe('completed')
    expect(result.iterations).toBe(60)
  }, 60_000)

  it('stops one that asks for the same thing over and over, soon and in plain words', async () => {
    const { result } = await run(() => 'package.json')
    expect(result.outcome).toBe('failed')
    expect(result.iterations).toBeLessThanOrEqual(12)
    expect(result.errorMessage).toContain('again and again')
  }, 60_000)

  it('tells the model once, a few steps ahead, to hand in what it has', () => {
    const messages: ModelFabricIrMessage[] = [{ role: 'user', parts: [{ kind: 'text', text: 'Go' }] }]
    const limit = createTurnLimit(messages)
    for (let step = 1; step <= PELAGO_DIRECT_MAX_ITERATIONS; step += 1) {
      limit.warnNearEnd(step, PELAGO_DIRECT_MAX_ITERATIONS)
      expect(messages[0]!.parts.length).toBe(step < PELAGO_DIRECT_MAX_ITERATIONS - 3 ? 1 : 2)
    }
    const short: ModelFabricIrMessage[] = [{ role: 'user', parts: [{ kind: 'text', text: 'Go' }] }]
    createTurnLimit(short).warnNearEnd(1, 4)
    expect(short[0]!.parts).toHaveLength(1)
  })
})
