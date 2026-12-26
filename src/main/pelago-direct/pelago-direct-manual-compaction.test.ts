// Unit & multi-turn E2E tests for W2-01 Pelago Direct manual compaction checkpoint persistence.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  const appended: { identity: unknown; body: unknown }[] = []
  const publish = vi.fn()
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
        appendItem: (identity: unknown, body: unknown) => appended.push({ identity, body }),
        publish
      },
      reads,
      readRecord: () => null,
      readBot: () => null,
      readGlobalDefaultModelFabric: () => null
    }
  } as unknown as PelagoDirectSession
  return { session, reads, appended, publish }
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

    const { session, reads, appended, publish } = makeFakeSession({
      sessionId: 'sess-manual-compact-e2e',
      items
    })

    const admission = await runPelagoDirectManualCompaction(session, makeCompactCommand('cmd-e2e'), {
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
    expect((appended[0]!.body as { text?: string }).text).toMatch(/Compacted \d+ earlier message/)
    expect((appended[1]!.body as { outcome?: string }).outcome).toBe('success')
    expect(getSessionCalibrationState('sess-manual-compact-e2e').compactionCount).toBe(1)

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

  it('does NOT falsely report compaction or arm thrash cooldown when history is too short to compact', async () => {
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
    const { session, appended } = makeFakeSession({
      sessionId: 'sess-manual-compact-noop',
      items
    })

    await runPelagoDirectManualCompaction(session, makeCompactCommand('cmd-noop'), {
      storageRoot: tempRoot,
      economyRunner: null
    })

    const statusText = (appended[0]!.body as { text?: string }).text ?? ''
    expect(statusText).not.toMatch(/Compacted \d+ earlier/i)
    expect(statusText).toMatch(/Nothing to compact/i)
    expect(getSessionCalibrationState('sess-manual-compact-noop').compactionCount).toBe(0)
    expect(await loadSessionCompactionCheckpoint('sess-manual-compact-noop', tempRoot)).toBeNull()
  })
})
