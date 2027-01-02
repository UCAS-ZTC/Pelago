// A report to a colleague is the last word of a turn: no further step is spent on telling an empty chat about it.
import { describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { PELAGO_DIRECT_COLLAB_TOOLS } from './pelago-direct-collab-tool-defs'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { PelagoDirectSteeringQueue } from './pelago-direct-steering'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const SESSION = 'report-ends'

async function run(answer: () => Record<string, unknown>, steering?: PelagoDirectSteeringQueue) {
  const seen: ModelFabricIrRequest[] = []
  const reportDelegation = vi.fn(async () => answer())
  const streamIr = vi.fn(async (_meta: unknown, ir: ModelFabricIrRequest) => {
    seen.push(ir)
    const isFirst = seen.length === 1
    return {
      providerId: 'mock',
      modelId: 'm',
      protocol: 'openai-chat' as const,
      events: (async function* () {
        if (isFirst) {
          yield { kind: 'block_start', blockKey: 'c', blockKind: 'tool_call', callId: 'call-1', name: 'delegation_report' } as const
          yield { kind: 'block_delta', blockKey: 'c', deltaType: 'tool_args', text: JSON.stringify({ summary: '做好了。' }) } as const
          yield { kind: 'block_stop', blockKey: 'c' } as const
          yield { kind: 'stream_end', stopReason: 'tool_use' } as const
          return
        }
        yield { kind: 'block_start', blockKey: 't', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 't', deltaType: 'text', text: '我已经交了。' } as const
        yield { kind: 'block_stop', blockKey: 't' } as const
        yield { kind: 'stream_end', stopReason: 'end_turn' } as const
      })(),
      getUsage: () => ({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }
  })
  const result = await runPelagoDirectTurnLoop({
    sessionId: SESSION,
    initialBotId: 'worker',
    botId: 'worker',
    hasBoundPersona: true,
    isBotHomeSession: true,
    agent: 'pelago-direct',
    launchDirectory: process.cwd(),
    turnScope: { kind: 'turn', turnItemId: 'turn-1' },
    selection: { providerId: 'mock', modelId: 'm' },
    policyVerified: true,
    systemPrompts: ['You are Pelago Direct.'],
    history: [],
    userParts: [{ kind: 'text', text: 'Do it' }],
    permissionMode: 'ask',
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    prompts: new PelagoDirectPromptRegistry(),
    actsForOwner: true,
    collabTools: PELAGO_DIRECT_COLLAB_TOOLS,
    pelagoDirectCollab: { reportDelegation, readGovernancePolicy: async () => 'balanced' },
    steering,
    sink: {
      appendItem: vi.fn(), bindLiveText: vi.fn(), publishLiveText: vi.fn(), setContextUsage: vi.fn(),
      setActivity: vi.fn(), publish: vi.fn()
    },
    modelFabricService: { streamIr },
    signal: new AbortController().signal
  } as never)
  expect(reportDelegation).toHaveBeenCalledTimes(1)
  return { result, steps: seen.length }
}

describe('a report', () => {
  it('to a colleague ends the turn', async () => {
    const { result, steps } = await run(() => ({ ok: true, status: 'submitted', turnEnds: true }))
    expect(result.outcome).toBe('completed')
    expect(steps).toBe(1)
  })

  it('to the owner still gets its closing words in the chat', async () => {
    expect((await run(() => ({ ok: true, status: 'submitted' }))).steps).toBe(2)
  })

  it('that was refused goes back to the employee', async () => {
    const { steps } = await run(() => {
      throw new Error('The file is missing. "turnEnds": true')
    })
    expect(steps).toBe(2)
  })

  it('does not swallow a message that came in meanwhile', async () => {
    const steering = new PelagoDirectSteeringQueue(SESSION)
    const { steps } = await run(() => {
      steering.enqueue({
        clientMessageId: 'm2', userItemId: 'u2', text: '改成 60 人', blocks: [{ type: 'text', text: '改成 60 人' }],
        requestedAt: 1, queuedAt: 1
      })
      return { ok: true, status: 'submitted', turnEnds: true }
    }, steering)
    expect(steps).toBe(2)
  })
})
