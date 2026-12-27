// Unit & multi-turn E2E tests for W2-01 Pelago Direct manual compaction checkpoint persistence.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION } from '../../shared/agent-session/conversation-context/agent-session-compaction'
import {
  latestStructuredAgentContextFacts,
  selectStructuredAgentContextUsage
} from '../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { PELAGO_DIRECT_AGENT } from './pelago-direct-agent-definition'
import {
  loadSessionCompactionCheckpoint,
  resetCompactionCheckpointsForTests
} from './pelago-direct-compaction-checkpoint-store'
import {
  getSessionCalibrationState,
  resetSessionCalibrationStatesForTests
} from './pelago-direct-context-usage'
import { replayJournalToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import { runPelagoDirectManualCompaction } from './pelago-direct-manual-compaction'
import type { PelagoDirectSession } from './pelago-direct-session-state'
import { resetToolClearingWatermarksForTests } from './pelago-direct-tool-clearing-store'

type FakeJournalItem = {
  itemId: string
  sequence: number
  body: {
    kind: 'message'
    role: 'user' | 'assistant'
    blocks: { type: 'text'; text: string }[]
  }
}

function makeFakeSession(args: {
  sessionId: string
  items: FakeJournalItem[]
  floor?: { epoch: string; sequence: number } | null
  epoch?: string
}) {
  const appended: { identity: unknown; body: unknown; options?: unknown }[] = []
  const publish = vi.fn()
  const setContextUsage = vi.fn()
  const epoch = args.epoch ?? 'ep-1'
  const reads = () => ({
    contextFloor: async () => args.floor ?? null,
    visitItems: async (
      _options: unknown,
      visitor: (
        itemId: string,
        sequence: number,
        body: FakeJournalItem['body'],
        attribution: undefined,
        item: FakeJournalItem
      ) => void
    ) => {
      for (const item of args.items) {
        visitor(item.itemId, item.sequence, item.body, undefined, item)
      }
    },
    cursor: async () => ({ epoch, sequence: args.items.length })
  })
  const session = {
    closed: false,
    holdsDispatch: false,
    selected: new Map([['model', 'default']]),
    deps: {
      sessionId: args.sessionId,
      standingInstructions: 'You are a helpful assistant.',
      sink: {
        appendItem: (identity: unknown, body: unknown, options?: unknown) =>
          appended.push({ identity, body, options }),
        setContextUsage,
        publish
      },
      reads,
      readRecord: () => null,
      readBot: () => null,
      readGlobalDefaultModelFabric: () => null
    }
  } as unknown as PelagoDirectSession
  return { session, reads, appended, publish, setContextUsage }
}

function makeCompactCommand(id = 'cmd-1') {
  return {
    clientMessageId: id,
    turnId: `compact:${id}`,
    identity: { provider: 'orca' as const, clientMessageId: `${id}-turn` },
    resultIdentity: { provider: 'orca' as const, clientMessageId: `${id}-result` },
    running: {
      kind: 'turn' as const,
      turnId: `compact:${id}`,
      state: 'running' as const,
      userItemId: 'u-1',
      startedAt: Date.now() - 10
    }
  }
}

describe('W2-01 Pelago Direct manual compaction (durable persistence)', () => {
  let tempRoot: string

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-manual-compact-'))
    resetSessionCalibrationStatesForTests()
    resetCompactionCheckpointsForTests()
    resetToolClearingWatermarksForTests()
  })

  afterEach(() => {
    resetSessionCalibrationStatesForTests()
    resetCompactionCheckpointsForTests()
    resetToolClearingWatermarksForTests()
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('advertises compact capability on PELAGO_DIRECT_AGENT', () => {
    expect(PELAGO_DIRECT_AGENT.capabilities.compact).toBe(true)
  })

  it('persists compacted checkpoint on disk so Turn N+1 sends compacted context instead of replaying full history', async () => {
    const items: FakeJournalItem[] = Array.from({ length: 12 }, (_, idx) => ({
      itemId: `item-${idx}`,
      sequence: idx + 1,
      body: {
        kind: 'message',
        role: idx % 2 === 0 ? 'user' : 'assistant',
        blocks: [{ type: 'text', text: `UNIQUE_EARLY_MARKER_${idx} ${'x'.repeat(2500)}` }]
      }
    }))

    const { session, reads, appended, publish, setContextUsage } = makeFakeSession({
      sessionId: 'sess-manual-compact-e2e',
      items
    })

    const cmd = makeCompactCommand('cmd-e2e')
    const admission = await runPelagoDirectManualCompaction(session, cmd, {
      storageRoot: tempRoot,
      economyRunner: async () => ({
        text: '## Goal\nKeep architecture lean.\n## Progress\nTurns 0-9 finished.\n## Decisions\nUse 0o600 checkpoint.\n## Next Steps\nProceed to Turn 12.',
        modelUsed: 'economy-mock'
      })
    })

    expect(admission).toEqual({ state: 'accepted', providerIdentity: null })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(appended).toHaveLength(2)
    expect((appended[0]!.body as { presentation?: string }).presentation).toBe('compaction')
    expect((appended[0]!.body as { tone?: string }).tone).toBe('neutral')
    expect((appended[0]!.body as { text?: string }).text).toMatch(
      /^Compacted \d+ earlier message\(s\) \([^)\s]+ -> [^)\s]+ tokens, -\d+%\)\.$/
    )
    const turnBody = appended[1]!.body as { outcome?: string; contextUsage?: { used?: unknown; window?: unknown } }
    expect(turnBody.outcome).toBe('success')
    expect(turnBody.contextUsage?.used).toBeDefined()
    expect(turnBody.contextUsage?.window).toBeDefined()
    expect(setContextUsage).toHaveBeenCalledTimes(1)
    expect(getSessionCalibrationState('sess-manual-compact-e2e').compactionCount).toBe(1)

    // Verify composer context ring immediately shows post-compaction estimated usage (NOT wiped to null!).
    const cmdTurnItemId = agentJournalItemKey(cmd.identity)
    const journalRows = [
      {
        itemId: 'prev-turn',
        sequence: 12,
        body: {
          kind: 'turn',
          turnId: 't-prev',
          state: 'completed',
          contextUsage: {
            used: {
              kind: 'estimate',
              usage: { inputTokens: 90_000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
              capturedAt: 100
            },
            window: { tokens: 128_000, capturedAt: 100 }
          }
        }
      },
      {
        itemId: cmdTurnItemId,
        sequence: 13,
        body: turnBody
      },
      {
        itemId: agentJournalItemKey(cmd.resultIdentity),
        sequence: 14,
        turnScope: { kind: 'turn' as const, turnItemId: cmdTurnItemId },
        body: appended[0]!.body
      }
    ]
    const facts = latestStructuredAgentContextFacts(journalRows as never)
    expect(facts.used).toBeDefined()
    expect(facts.window).toBeDefined()
    const summary = selectStructuredAgentContextUsage(journalRows as never)
    expect(summary).not.toBeNull()
    expect(summary!.usedTokens).toBeGreaterThan(0)
    expect(summary!.usedTokens!).toBeLessThan(90_000)

    // Clear in-memory cache to prove the checkpoint actually persisted to disk (survives restart).
    resetCompactionCheckpointsForTests()
    const onDisk = await loadSessionCompactionCheckpoint('sess-manual-compact-e2e', tempRoot)
    expect(onDisk).not.toBeNull()
    expect(onDisk?.throughSequence).toBe(12)
    expect(onDisk?.checkpointText).toContain('Use 0o600 checkpoint.')

    // Append Turn N+1 (sequence 13 user + sequence 14 assistant) and replay for Turn N+2.
    items.push({
      itemId: 'item-12',
      sequence: 13,
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'FOLLOWUP_AFTER_COMPACT_USER' }]
      }
    })
    items.push({
      itemId: 'item-13',
      sequence: 14,
      body: {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'FOLLOWUP_AFTER_COMPACT_ASSISTANT' }]
      }
    })

    const replayed = await replayJournalToIrMessagesWithMeta(reads() as never, {
      sessionId: 'sess-manual-compact-e2e',
      compactionStorageRoot: tempRoot
    })
    const flattened = replayed.messages
      .flatMap((m) => m.parts.map((p) => (p.kind === 'text' ? p.text : '')))
      .join('\n')

    // Turn N+1 MUST receive the compacted checkpoint + new post-compaction turns, NOT raw evicted early turns!
    expect(flattened).toContain('Use 0o600 checkpoint.')
    expect(flattened).toContain('FOLLOWUP_AFTER_COMPACT_USER')
    expect(flattened).toContain('FOLLOWUP_AFTER_COMPACT_ASSISTANT')
    expect(flattened).not.toContain(`UNIQUE_EARLY_MARKER_0 ${'x'.repeat(500)}`)
    expect(replayed.messages.length).toBeLessThan(items.length)
    // Pre-checkpoint user texts must still be preserved for attachment allowlists.
    expect(replayed.postFloorUserTexts?.some((t) => t.includes('UNIQUE_EARLY_MARKER_0'))).toBe(true)
  })

  it('does NOT falsely report compaction, emit compaction presentation, or wipe context ring when history is too short to compact', async () => {
    const items: FakeJournalItem[] = [
      {
        itemId: 'item-0',
        sequence: 1,
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Hello' }] }
      },
      {
        itemId: 'item-1',
        sequence: 2,
        body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Hi there!' }] }
      }
    ]
    const { session, appended, setContextUsage } = makeFakeSession({
      sessionId: 'sess-manual-compact-noop',
      items
    })

    const cmd = makeCompactCommand('cmd-noop')
    await runPelagoDirectManualCompaction(session, cmd, {
      storageRoot: tempRoot,
      economyRunner: null
    })

    const statusBody = appended[0]!.body as { text?: string; tone?: string; presentation?: string }
    expect(statusBody.text ?? '').not.toMatch(/Compacted \d+ earlier/i)
    expect(statusBody.text ?? '').toMatch(/Nothing to compact/i)
    expect(statusBody.presentation).toBe(AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION)
    expect(statusBody.tone).toBe('warning')
    expect(setContextUsage).not.toHaveBeenCalled()
    expect(getSessionCalibrationState('sess-manual-compact-noop').compactionCount).toBe(0)
    expect(await loadSessionCompactionCheckpoint('sess-manual-compact-noop', tempRoot)).toBeNull()

    // Prior context usage MUST remain intact (never wiped by compaction-skipped!).
    const facts = latestStructuredAgentContextFacts([
      {
        itemId: 'prev-turn',
        sequence: 2,
        body: {
          kind: 'turn',
          turnId: 't-prev',
          state: 'completed',
          contextUsage: {
            used: {
              kind: 'estimate',
              usage: { inputTokens: 12_000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
              capturedAt: 100
            },
            window: { tokens: 128_000, capturedAt: 100 }
          }
        }
      },
      {
        itemId: agentJournalItemKey(cmd.resultIdentity),
        sequence: 3,
        body: statusBody
      }
    ] as never)
    expect(facts.used?.kind).toBe('estimate')
  })

  it('emits honest error status without compaction presentation and preserves context ring on persistence failure', async () => {
    const items: FakeJournalItem[] = Array.from({ length: 12 }, (_, idx) => ({
      itemId: `item-${idx}`,
      sequence: idx + 1,
      body: {
        kind: 'message',
        role: idx % 2 === 0 ? 'user' : 'assistant',
        blocks: [{ type: 'text', text: `PERSIST_FAIL_${idx} ${'z'.repeat(2500)}` }]
      }
    }))
    // Point storageRoot at a regular file so checkpoint directory creation fails deterministically.
    const blockingFile = path.join(tempRoot, 'not-a-directory')
    fs.writeFileSync(blockingFile, 'block')

    const { session, appended, setContextUsage } = makeFakeSession({
      sessionId: 'sess-manual-compact-fail',
      items
    })
    const cmd = makeCompactCommand('cmd-fail')
    await runPelagoDirectManualCompaction(session, cmd, {
      storageRoot: blockingFile,
      economyRunner: null
    })

    const statusBody = appended[0]!.body as { text?: string; tone?: string; presentation?: string }
    const turnBody = appended[1]!.body as { outcome?: string; contextUsage?: unknown }
    expect(statusBody.tone).toBe('error')
    expect(statusBody.presentation).toBeUndefined()
    expect(statusBody.text).toContain('could not be persisted')
    expect(turnBody.outcome).toBe('failure')
    expect(turnBody.contextUsage).toBeUndefined()
    expect(setContextUsage).not.toHaveBeenCalled()

    // Prior context usage MUST remain intact on persistence failure.
    const facts = latestStructuredAgentContextFacts([
      {
        itemId: 'prev-turn',
        sequence: 12,
        body: {
          kind: 'turn',
          turnId: 't-prev',
          state: 'completed',
          contextUsage: {
            used: {
              kind: 'estimate',
              usage: { inputTokens: 45_000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
              capturedAt: 100
            },
            window: { tokens: 128_000, capturedAt: 100 }
          }
        }
      },
      {
        itemId: agentJournalItemKey(cmd.resultIdentity),
        sequence: 13,
        body: statusBody
      }
    ] as never)
    expect(facts.used?.kind).toBe('estimate')
  })

  it('preserves an existing 4-part L2 checkpoint on repeated manual compaction when no older turns remain', async () => {
    const items: FakeJournalItem[] = Array.from({ length: 10 }, (_, idx) => ({
      itemId: `item-${idx}`,
      sequence: idx + 1,
      body: {
        kind: 'message',
        role: idx % 2 === 0 ? 'user' : 'assistant',
        blocks: [{ type: 'text', text: `L2_PROTECT_TURN_${idx} ${'q'.repeat(1600)}` }]
      }
    }))
    const { session, appended } = makeFakeSession({
      sessionId: 'sess-manual-compact-l2-protect',
      items
    })
    const richCheckpoint = [
      '## 1. Goal & Constraints',
      `Preserve every architecture constraint ${'A'.repeat(1200)}`,
      '## 2. Completed Progress',
      'Finished turns 0 through 7 with verified migrations.',
      '## 3. Modified Files & Hard Facts',
      '`src/main/pelago-direct/pelago-direct-anchored-compaction.ts`',
      '## 4. Pending & Next Steps',
      'Keep full 4-part checkpoint intact across repeated /compact clicks.'
    ].join('\n')

    const economyRunner = vi.fn(async () => ({
      text: richCheckpoint,
      modelUsed: 'economy-mock'
    }))

    // 1st manual compact creates the durable 4-part L2 checkpoint on disk.
    await runPelagoDirectManualCompaction(session, makeCompactCommand('cmd-l2-first'), {
      storageRoot: tempRoot,
      economyRunner
    })
    expect((appended[0]!.body as { presentation?: string }).presentation).toBe('compaction')
    const afterFirst = await loadSessionCompactionCheckpoint(
      'sess-manual-compact-l2-protect',
      tempRoot
    )
    expect(afterFirst?.checkpointText).toContain('Preserve every architecture constraint')
    expect(afterFirst?.checkpointText).toContain('Keep full 4-part checkpoint intact')

    // Simulate a 3-message replayed checkpoint state: [checkpoint, assistant(tool_call), user(tool_result)]
    // (length 3 > 2 and > 256 tokens, but only 1 atomic unit after checkpoint so evicted.length === 0).
    const savedBeforeSecond = await loadSessionCompactionCheckpoint(
      'sess-manual-compact-l2-protect',
      tempRoot
    )
    expect(savedBeforeSecond).not.toBeNull()
    const { saveSessionCompactionCheckpoint } = await import(
      './pelago-direct-compaction-checkpoint-store'
    )
    const threeMsgCheckpoint = {
      ...savedBeforeSecond!,
      throughSequence: 10,
      messages: [
        { role: 'user' as const, parts: [{ kind: 'text' as const, text: savedBeforeSecond!.checkpointText! }] },
        {
          role: 'assistant' as const,
          parts: [{ kind: 'tool_call' as const, id: 'tc-1', name: 'read_file', argsJson: '{"path":"a.ts"}' }]
        },
        {
          role: 'user' as const,
          parts: [
            { kind: 'tool_result' as const, callId: 'tc-1', name: 'read_file', text: `ok ${'y'.repeat(800)}`, isError: false }
          ]
        }
      ]
    }
    await saveSessionCompactionCheckpoint(threeMsgCheckpoint, tempRoot)

    appended.length = 0
    economyRunner.mockClear()
    await runPelagoDirectManualCompaction(session, makeCompactCommand('cmd-l2-repeat'), {
      storageRoot: tempRoot,
      economyRunner
    })

    const repeatStatus = appended[0]!.body as { text?: string; tone?: string; presentation?: string }
    expect(repeatStatus.presentation).toBe(AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION)
    expect(repeatStatus.tone).toBe('warning')
    expect(repeatStatus.text).toMatch(/Nothing to compact/i)
    expect(economyRunner).not.toHaveBeenCalled()

    // Verify the rich 4-part L2 checkpoint on disk was NOT overwritten or degraded to L0!
    resetCompactionCheckpointsForTests()
    const afterSecond = await loadSessionCompactionCheckpoint(
      'sess-manual-compact-l2-protect',
      tempRoot
    )
    expect(afterSecond?.checkpointText).toBe(savedBeforeSecond!.checkpointText)
    expect(afterSecond?.messages[0]?.parts[0]).toEqual(threeMsgCheckpoint.messages[0]!.parts[0])
  })
})
