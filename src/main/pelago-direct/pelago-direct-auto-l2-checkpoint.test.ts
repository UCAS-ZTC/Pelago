// Unit & multi-turn restart tests for safe automatic in-turn L2 anchored compaction checkpoint persistence.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import * as checkpoints from './pelago-direct-compaction-checkpoint-store'
import {
  loadSessionCompactionCheckpoint,
  resetCompactionCheckpointsForTests
} from './pelago-direct-compaction-checkpoint-store'
import { resetSessionCalibrationStatesForTests } from './pelago-direct-context-usage'
import { replayJournalToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { resetToolClearingWatermarksForTests } from './pelago-direct-tool-clearing-store'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

type FakeRow = {
  itemId: string
  sequence: number
  body: {
    kind: 'message'
    role: 'user' | 'assistant'
    blocks: { type: 'text'; text: string }[]
  }
}

function makeReads(rows: FakeRow[], options?: { epoch?: string; floor?: { epoch: string; sequence: number } | null }) {
  const epoch = options?.epoch ?? 'ep-auto-l2'
  return {
    contextFloor: async () => options?.floor ?? null,
    visitItems: async (
      _opts: unknown,
      visitor: (itemId: string, sequence: number, body: FakeRow['body'], attr: undefined, item: FakeRow) => void
    ) => {
      for (const row of rows) {
        visitor(row.itemId, row.sequence, row.body, undefined, row)
      }
    },
    cursor: async () => ({ epoch, sequence: rows.at(-1)?.sequence ?? 0 })
  }
}

function makeSink() {
  return {
    appendItem: vi.fn(),
    bindLiveText: vi.fn(),
    publishLiveText: vi.fn(),
    setContextUsage: vi.fn(),
    setActivity: vi.fn(),
    publish: vi.fn()
  }
}

describe('Automatic in-turn L2 anchored compaction checkpoint persistence', () => {
  let tempRoot: string

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'pelago-auto-l2-ckpt-'))
    resetCompactionCheckpointsForTests()
    resetSessionCalibrationStatesForTests()
    resetToolClearingWatermarksForTests()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    resetCompactionCheckpointsForTests()
    resetSessionCalibrationStatesForTests()
    resetToolClearingWatermarksForTests()
    await rm(tempRoot, { recursive: true, force: true })
  })

  it.each([false, true])('keeps replay consistent across restart (checkpoint write failure: %s)', async (writeFails) => {
    const sessionId = 'sess-auto-l2-persist'
    const syntheticSecret = ['sk', 'auto', 'l2', 'secret', '998877'].join('-')
    const rows: FakeRow[] = Array.from({ length: 10 }, (_, idx) => ({
      itemId: `hist-${idx}`,
      sequence: idx + 1,
      body: {
        kind: 'message',
        role: idx % 2 === 0 ? 'user' : 'assistant',
        blocks: [
          {
            type: 'text',
            text: `EARLY_HISTORY_${idx} ${idx === 0 ? `token=${syntheticSecret}` : ''} ${'background prose '.repeat(140)}`
          }
        ]
      }
    }))
    // Current active turn user message persisted in SQLite at sequence 11 (excluded from replay via skipItemIds!).
    rows.push({
      itemId: 'u-turn-active',
      sequence: 11,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'ACTIVE_TURN_PROMPT_UNIQUE' }] }
    })

    const replay = await replayJournalToIrMessagesWithMeta(makeReads(rows) as never, {
      sessionId,
      compactionStorageRoot: tempRoot,
      skipItemIds: new Set(['u-turn-active'])
    })
    // CRITICAL INVARIANT: replay.maxSequence MUST stay at 10 (strictly before active turn seq 11!).
    expect(replay.maxSequence).toBe(10)

    const streamIr = vi.fn(async () => ({
      providerId: 'mock',
      modelId: 'gpt-4o-mini',
      protocol: 'openai-chat' as const,
      events: (async function* () {
        yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'ACTIVE_TURN_REPLY_UNIQUE' } as const
        yield { kind: 'block_stop', blockKey: 't0' } as const
        yield { kind: 'stream_end', stopReason: 'end_turn' } as const
      })(),
      getUsage: () => ({ inputTokens: 1_200, outputTokens: 30, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }))

    const emitNotice = vi.fn()
    if (writeFails) {
      await checkpoints.saveSessionCompactionCheckpoint({
        version: 1, sessionId, floorKey: '0', epoch: 'ep-auto-l2', throughSequence: 2,
        messages: [{ role: 'user', parts: [{ kind: 'text', text: 'PREVIOUS_CHECKPOINT' }] }],
        checkpointText: 'PREVIOUS_CHECKPOINT', compactedMessages: 2, trimmedToolResults: 0,
        updatedAt: 1
      }, tempRoot)
      vi.spyOn(checkpoints, 'saveSessionCompactionCheckpoint')
        .mockRejectedValueOnce(new Error('private disk path'))
    }
    const turnRes = await runPelagoDirectTurnLoop({
      emitNotice,
      sessionId,
      agent: 'pelago-direct',
      launchDirectory: tempRoot,
      turnScope: { kind: 'turn', turnItemId: 'turn-active' },
      selection: { providerId: 'mock', modelId: 'gpt-4o-mini' },
      policyVerified: true,
      contextProfile: {
        contextWindowTokens: 8_192,
        source: 'configured',
        isLocalProvider: false,
        isOllamaEndpoint: false,
        supportsTools: true,
        compactToolsMode: true
      },
      systemPrompts: ['You are Pelago Direct.'],
      history: replay.messages,
      userParts: [{ kind: 'text', text: 'ACTIVE_TURN_PROMPT_UNIQUE' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr },
      signal: new AbortController().signal,
      compactionStorageRoot: tempRoot,
      vaultSecrets: [syntheticSecret],
      replayCheckpointAnchor: {
        floorKey: replay.floorKey ?? '0',
        epoch: replay.epoch ?? null,
        throughSequence: replay.maxSequence!,
        priorCompactedMessages: replay.compactedMessages
      },
      economyCompactionRunner: async (_prompt, _sig, meta) => {
        if (meta?.phase === 'checkpoint') {
          return {
            modelUsed: 'economy/fast',
            text: [
              '## 1. Goal & Constraints',
              `- Preserve architecture (never leak ${syntheticSecret})`,
              '## 2. Completed Progress',
              '- Completed turns 1..5',
              '## 3. Modified Files & Hard Facts',
              '- `src/main/pelago-direct/pelago-direct-turn-loop-compaction.ts`',
              '## 4. Pending & Next Steps',
              '- Answer active turn'
            ].join('\n')
          }
        }
        return null
      }
    })

    expect(turnRes.outcome).toBe('completed')

    // Simulate full process restart by clearing in-memory checkpoint cache.
    resetCompactionCheckpointsForTests()
    const onDisk = await loadSessionCompactionCheckpoint(sessionId, tempRoot)
    expect(onDisk).not.toBeNull()
    const warning = 'The automatic summary could not be saved. This turn can continue, but later turns may need to summarize again.'
    if (writeFails) {
      expect(emitNotice).toHaveBeenCalledWith(warning, 'turn-notice')
      expect(JSON.stringify(emitNotice.mock.calls)).not.toContain('private disk path')
      expect(onDisk?.throughSequence).toBe(2)
      expect(onDisk?.checkpointText).toBe('PREVIOUS_CHECKPOINT')
      const recovered = await replayJournalToIrMessagesWithMeta(makeReads(rows) as never, {
        sessionId, compactionStorageRoot: tempRoot
      })
      const history = JSON.stringify(recovered.messages)
      expect(history).toContain('PREVIOUS_CHECKPOINT')
      // The prior checkpoint covers the first complete user/assistant pair.
      for (let i = 2; i < 10; i++) {
        expect(history.split(`EARLY_HISTORY_${i} `)).toHaveLength(2)
      }
      expect(history.match(/ACTIVE_TURN_PROMPT_UNIQUE/g)).toHaveLength(1)
      return
    }
    expect(emitNotice).not.toHaveBeenCalledWith(warning, 'turn-notice')
    expect(onDisk!.throughSequence).toBe(10)
    expect(onDisk!.floorKey).toBe('0')
    expect(onDisk!.epoch).toBe('ep-auto-l2')
    expect(onDisk!.checkpointText).toContain('Completed turns 1..5')
    // Vault secret MUST be scrubbed before touching disk!
    expect(JSON.stringify(onDisk)).not.toContain(syntheticSecret)
    // Active turn user prompt MUST NOT be baked into the pre-turn checkpoint!
    expect(JSON.stringify(onDisk!.messages)).not.toContain('ACTIVE_TURN_PROMPT_UNIQUE')

    // Now the active turn settles its assistant reply at sequence 12, and Turn N+1 starts at sequence 13.
    rows.push({
      itemId: 'a-turn-active',
      sequence: 12,
      body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'ACTIVE_TURN_REPLY_UNIQUE' }] }
    })
    rows.push({
      itemId: 'u-turn-next',
      sequence: 13,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'NEXT_TURN_PROMPT' }] }
    })

    const nextReplay = await replayJournalToIrMessagesWithMeta(makeReads(rows) as never, {
      sessionId,
      compactionStorageRoot: tempRoot,
      skipItemIds: new Set(['u-turn-next'])
    })
    const flattened = nextReplay.messages
      .flatMap((m) => m.parts.map((p) => (p.kind === 'text' ? p.text : '')))
      .join('\n')

    expect(flattened).toContain('Completed turns 1..5')
    // Active turn user prompt & reply MUST appear EXACTLY ONCE (zero loss, zero duplication)!
    expect(flattened.match(/ACTIVE_TURN_PROMPT_UNIQUE/g)?.length).toBe(1)
    expect(flattened.match(/ACTIVE_TURN_REPLY_UNIQUE/g)?.length).toBe(1)
    expect(flattened).not.toContain('EARLY_HISTORY_0')
    expect(nextReplay.maxSequence).toBe(12)

    // Advancing contextFloor past throughSequence (/clear) MUST invalidate the persisted checkpoint!
    const clearedReplay = await replayJournalToIrMessagesWithMeta(
      makeReads(rows, { floor: { epoch: 'ep-auto-l2', sequence: 12 } }) as never,
      {
        sessionId,
        compactionStorageRoot: tempRoot,
        skipItemIds: new Set(['u-turn-next'])
      }
    )
    expect(clearedReplay.messages).toHaveLength(0)
  })

  it('keeps pre-turn checkpoint intact on interrupted turn and refuses to persist mixed in-turn evictions during multi-pass long turns', async () => {
    const sessionId = 'sess-auto-l2-long-turn'
    const history: ModelFabricIrMessage[] = Array.from({ length: 8 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'user' : 'assistant',
      parts: [{ kind: 'text', text: `PRE_TURN_MSG_${idx} ${'detail '.repeat(140)}` }]
    }))

    let iter = 0
    let checkpointCalls = 0
    const controller = new AbortController()
    const streamIr = vi.fn(async () => {
      iter += 1
      if (iter === 1) {
        return {
          providerId: 'mock',
          modelId: 'gpt-4o-mini',
          protocol: 'openai-chat' as const,
          events: (async function* () {
            yield { kind: 'block_start', blockKey: 'c1', blockKind: 'tool_call', callId: 'tc-1', name: 'list_files' } as const
            yield { kind: 'block_delta', blockKey: 'c1', deltaType: 'tool_args', text: '{}' } as const
            yield { kind: 'block_stop', blockKey: 'c1' } as const
            yield { kind: 'stream_end', stopReason: 'tool_use' } as const
          })(),
          getUsage: () => ({ inputTokens: 6_500, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 })
        }
      }
      // Interrupt on iteration 2 after pass-1 checkpoint already persisted!
      controller.abort()
      return {
        providerId: 'mock',
        modelId: 'gpt-4o-mini',
        protocol: 'openai-chat' as const,
        events: (async function* () {
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 1_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId,
      agent: 'pelago-direct',
      launchDirectory: tempRoot,
      turnScope: { kind: 'turn', turnItemId: 'turn-int' },
      selection: { providerId: 'mock', modelId: 'gpt-4o-mini' },
      policyVerified: true,
      contextProfile: {
        contextWindowTokens: 8_192,
        source: 'configured',
        isLocalProvider: false,
        isOllamaEndpoint: false,
        supportsTools: true,
        compactToolsMode: true
      },
      systemPrompts: ['You are Pelago Direct.'],
      history,
      userParts: [{ kind: 'text', text: 'INTERRUPTED_TURN_USER_MSG' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(['list_files']),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr },
      signal: controller.signal,
      compactionStorageRoot: tempRoot,
      replayCheckpointAnchor: {
        floorKey: '0',
        epoch: 'ep-int',
        throughSequence: 8,
        priorCompactedMessages: 0
      },
      economyCompactionRunner: async (_prompt, _sig, meta) => {
        if (meta?.phase === 'checkpoint') {
          checkpointCalls += 1
          return {
            modelUsed: 'economy/fast',
            text: [
              '## 1. Goal & Constraints',
              '- Keep interrupted turn safe',
              '## 2. Completed Progress',
              `- Checkpoint pass #${checkpointCalls}`,
              '## 3. Modified Files & Hard Facts',
              '- None',
              '## 4. Pending & Next Steps',
              '- Continue'
            ].join('\n')
          }
        }
        return null
      }
    })

    expect(res.outcome).toBe('interrupted')
    resetCompactionCheckpointsForTests()
    const onDisk = await loadSessionCompactionCheckpoint(sessionId, tempRoot)
    expect(onDisk).not.toBeNull()
    expect(onDisk!.throughSequence).toBe(8)
    expect(onDisk!.checkpointText).toContain('Checkpoint pass #1')
    expect(JSON.stringify(onDisk!.messages)).not.toContain('INTERRUPTED_TURN_USER_MSG')
    expect(JSON.stringify(onDisk!.messages)).not.toContain('tc-1')
  })

  it('does NOT overwrite persisted pre-turn checkpoint when a later L2 pass in the same long turn evicts in-turn tool calls', async () => {
    const sessionId = 'sess-auto-l2-multipass'
    const history: ModelFabricIrMessage[] = Array.from({ length: 8 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'user' : 'assistant',
      parts: [{ kind: 'text', text: `MULTI_PRE_${idx} ${'history context '.repeat(140)}` }]
    }))

    let iter = 0
    let checkpointPass = 0
    const bigToolArg = JSON.stringify({ path: 'package.json' })
    const streamIr = vi.fn(async () => {
      iter += 1
      if (iter <= 3) {
        const callId = `multi-tc-${iter}`
        return {
          providerId: 'mock',
          modelId: 'gpt-4o-mini',
          protocol: 'openai-chat' as const,
          events: (async function* () {
            yield { kind: 'block_start', blockKey: `c${iter}`, blockKind: 'tool_call', callId, name: 'read_file' } as const
            yield { kind: 'block_delta', blockKey: `c${iter}`, deltaType: 'tool_args', text: bigToolArg } as const
            yield { kind: 'block_stop', blockKey: `c${iter}` } as const
            yield { kind: 'stream_end', stopReason: 'tool_use' } as const
          })(),
          getUsage: () => ({ inputTokens: 7_200, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 })
        }
      }
      return {
        providerId: 'mock',
        modelId: 'gpt-4o-mini',
        protocol: 'openai-chat' as const,
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Multi-pass complete.' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 2_000, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId,
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 'turn-multi' },
      selection: { providerId: 'mock', modelId: 'gpt-4o-mini' },
      policyVerified: true,
      contextProfile: {
        contextWindowTokens: 8_192,
        source: 'configured',
        isLocalProvider: false,
        isOllamaEndpoint: false,
        supportsTools: true,
        compactToolsMode: true
      },
      systemPrompts: ['You are Pelago Direct.'],
      history,
      userParts: [{ kind: 'text', text: 'MULTI_PASS_ACTIVE_USER_PROMPT' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(['read_file']),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr },
      signal: new AbortController().signal,
      compactionStorageRoot: tempRoot,
      replayCheckpointAnchor: {
        floorKey: '0',
        epoch: 'ep-multi',
        throughSequence: 8,
        priorCompactedMessages: 0
      },
      economyCompactionRunner: async (_prompt, _sig, meta) => {
        if (meta?.phase === 'checkpoint') {
          checkpointPass += 1
          return {
            modelUsed: 'economy/fast',
            text: [
              '## 1. Goal & Constraints',
              '- Keep multi-pass anchor clean',
              '## 2. Completed Progress',
              `- Auto L2 pass #${checkpointPass}`,
              '## 3. Modified Files & Hard Facts',
              '- `package.json`',
              '## 4. Pending & Next Steps',
              '- Complete turn'
            ].join('\n')
          }
        }
        return null
      }
    })

    expect(res.outcome).toBe('completed')
    expect(checkpointPass).toBeGreaterThanOrEqual(1)
    resetCompactionCheckpointsForTests()
    const onDisk = await loadSessionCompactionCheckpoint(sessionId, tempRoot)
    expect(onDisk).not.toBeNull()
    expect(onDisk!.throughSequence).toBe(8)
    // Disk checkpoint MUST NEVER contain active-turn prompt or in-turn tool calls!
    expect(JSON.stringify(onDisk!.messages)).not.toContain('MULTI_PASS_ACTIVE_USER_PROMPT')
    expect(JSON.stringify(onDisk!.messages)).not.toContain('multi-tc-')
  })
})
