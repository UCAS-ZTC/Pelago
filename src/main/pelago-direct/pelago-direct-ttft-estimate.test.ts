import { describe, expect, it, vi } from 'vitest'
import { computeDirectContextBudget } from './pelago-direct-context-budget'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { settlePelagoDirectTurn } from './pelago-direct-local-commands'
import { publishDirectTurnEstimatedContextTokens } from './pelago-direct-turn-loop-iteration'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'

describe('pelago-direct TTFT estimatedContextTokens propagation', () => {
  it('publishes pre-dispatch estimatedContextTokens via sink.setActivity', () => {
    const setActivity = vi.fn()
    const iterBudget = computeDirectContextBudget({
      contextWindowTokens: 32_768,
      systemPrompts: ['You are a helpful coding assistant.'],
      tools: []
    })
    const tokens = publishDirectTurnEstimatedContextTokens(
      {
        turnId: 'turn-ttft-1',
        turnScope: { kind: 'turn', turnItemId: 'item-turn-1' },
        sink: { setActivity }
      } as unknown as PelagoDirectTurnParams,
      iterBudget,
      [{ role: 'user', parts: [{ kind: 'text', text: 'Summarize this repository in detail.' }] }]
    )
    expect(tokens).toBeGreaterThan(0)
    expect(setActivity).toHaveBeenCalledWith({
      turnId: 'turn-ttft-1',
      text: '',
      estimatedContextTokens: tokens
    })
  })

  it('emits estimatedContextTokens before stream opens and clears it when first token streams', async () => {
    const activityCalls: unknown[] = []
    const events: ModelFabricStreamEvent[] = [
      { kind: 'block_start', blockKey: 't0', blockKind: 'text' },
      { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Hello!' },
      { kind: 'block_stop', blockKey: 't0' },
      { kind: 'stream_end', stopReason: 'end_turn' }
    ]

    const result = await runPelagoDirectTurnLoop({
      sessionId: 'sess-ttft',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnId: 'turn-ttft-2',
      turnScope: { kind: 'turn', turnItemId: 'item-turn-2' },
      selection: { providerId: 'ollama', modelId: 'qwen3:32b' },
      systemPrompts: ['System prompt context.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Explain event loops.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: {
        appendItem: vi.fn(),
        publish: vi.fn(),
        bindLiveText: vi.fn(() => () => {}),
        publishLiveText: vi.fn(() => ({ accepted: true as const })),
        setActivity: (activity) => {
          activityCalls.push(activity)
        }
      },
      modelFabricService: {
        streamIr: async () => ({
          providerId: 'ollama',
          modelId: 'qwen3:32b',
          protocol: 'openai-chat',
          events: (async function* () {
            // Confirm estimatedContextTokens was already emitted BEFORE the first token arrives.
            expect(activityCalls.length).toBeGreaterThanOrEqual(1)
            for (const ev of events) {
              yield ev
            }
          })(),
          getUsage: () => ({
            inputTokens: 120,
            outputTokens: 10,
            cacheReadTokens: 0,
            cacheCreationTokens: 0
          })
        })
      },
      signal: new AbortController().signal,
      toolsDisabled: true
    })

    expect(result.outcome).toBe('completed')
    expect(activityCalls[0]).toMatchObject({
      turnId: 'turn-ttft-2',
      text: ''
    })
    expect(
      (activityCalls[0] as { estimatedContextTokens?: number }).estimatedContextTokens
    ).toBeGreaterThan(0)
    // Cleared on first streamed token so TTFT hint hides immediately.
    expect(activityCalls).toContain(null)
  })

  it('always clears sink.setActivity(null) on pre-first-token stream errors, aborts, and turn settlement', async () => {
    const errorActivityCalls: unknown[] = []
    const failedResult = await runPelagoDirectTurnLoop({
      sessionId: 'sess-ttft-err',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnId: 'turn-ttft-err',
      turnScope: { kind: 'turn', turnItemId: 'item-turn-err' },
      selection: { providerId: 'ollama', modelId: 'qwen3:32b' },
      systemPrompts: ['System prompt context.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Trigger pre-first-token error.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: {
        appendItem: vi.fn(),
        publish: vi.fn(),
        bindLiveText: vi.fn(() => () => {}),
        publishLiveText: vi.fn(() => ({ accepted: true as const })),
        setActivity: (activity) => {
          errorActivityCalls.push(activity)
        }
      },
      modelFabricService: {
        streamIr: async () => {
          throw new Error('HTTP 502 Bad Gateway before first token')
        }
      },
      signal: new AbortController().signal,
      toolsDisabled: true
    })

    expect(failedResult.outcome).toBe('failed')
    expect(errorActivityCalls[0]).toMatchObject({ turnId: 'turn-ttft-err' })
    expect(errorActivityCalls.at(-1)).toBeNull()

    const abortController = new AbortController()
    const abortActivityCalls: unknown[] = []
    const abortedResult = await runPelagoDirectTurnLoop({
      sessionId: 'sess-ttft-abort',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnId: 'turn-ttft-abort',
      turnScope: { kind: 'turn', turnItemId: 'item-turn-abort' },
      selection: { providerId: 'ollama', modelId: 'qwen3:32b' },
      systemPrompts: ['System prompt context.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Abort before first token.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: {
        appendItem: vi.fn(),
        publish: vi.fn(),
        bindLiveText: vi.fn(() => () => {}),
        publishLiveText: vi.fn(() => ({ accepted: true as const })),
        setActivity: (activity) => {
          abortActivityCalls.push(activity)
        }
      },
      modelFabricService: {
        streamIr: async () => {
          abortController.abort()
          throw new Error('aborted')
        }
      },
      signal: abortController.signal,
      toolsDisabled: true
    })

    expect(abortedResult.outcome).toBe('interrupted')
    expect(abortActivityCalls.at(-1)).toBeNull()

    const settleSetActivity = vi.fn()
    settlePelagoDirectTurn({
      sessionId: 'sess-settle',
      turnId: 'turn-settle',
      turnIdentity: buildDirectJournalIdentity('pelago-direct', 'sess-settle', 'turn-settle'),
      turnScope: { kind: 'turn', turnItemId: 'turn-settle' },
      userItemId: 'user-1',
      startedAt: Date.now() - 1000,
      requestedAt: Date.now() - 1000,
      sink: {
        appendItem: vi.fn(),
        publish: vi.fn(),
        bindLiveText: vi.fn(() => () => {}),
        publishLiveText: vi.fn(() => ({ accepted: true as const })),
        setActivity: settleSetActivity
      } as never,
      isEnded: () => false,
      outcome: 'failed',
      errorMessage: 'HTTP 502 Bad Gateway'
    })
    expect(settleSetActivity).toHaveBeenCalledWith(null)
  })
})
