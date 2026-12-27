// Regression fence: every Direct compaction path hands the employee's tier ceiling to the summary model picker.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'

const pick = vi.hoisted(() => vi.fn())
vi.mock('../bots/pelago-model-routing/pelago-model-subrun-http', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../bots/pelago-model-routing/pelago-model-subrun-http')
  >()),
  tryRunHandoffCheckpointViaModelFabric: pick
}))

import { runPelagoDirectManualCompaction } from './pelago-direct-manual-compaction'
import type { PelagoDirectSession } from './pelago-direct-session-state'
import { applyDirectIterationCompaction } from './pelago-direct-turn-loop-compaction'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'
import { applyEmergencyOverflowCompaction } from './pelago-direct-turn-recovery'

const TIERS = ['economy'] as const

function longHistory(): ModelFabricIrMessage[] {
  return Array.from({ length: 14 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    parts: [{ kind: 'text', text: `turn ${index} ${'x'.repeat(4000)}` }]
  }))
}

function expectTiersPassed(): void {
  expect(pick).toHaveBeenCalled()
  for (const call of pick.mock.calls) {
    expect(call[2]).toMatchObject({ botId: 'b1', allowedTiers: TIERS })
  }
}

function manualSession(resolveBotAllowedTiers: () => Promise<readonly string[]>) {
  const items = longHistory().map((message, index) => ({
    itemId: `i${index}`,
    sequence: index + 1,
    body: { kind: 'message', role: message.role, blocks: [{ type: 'text', text: 'y'.repeat(4000) }] }
  }))
  return {
    closed: false,
    holdsDispatch: false,
    selected: new Map([['model', 'default']]),
    deps: {
      sessionId: 'tier-manual',
      standingInstructions: 'x',
      sink: { appendItem: vi.fn(), setContextUsage: vi.fn(), publish: vi.fn() },
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async (_options: unknown, visit: (...args: unknown[]) => void) => {
          for (const item of items) {
            visit(item.itemId, item.sequence, item.body, undefined, item)
          }
        },
        cursor: async () => ({ epoch: 'e', sequence: items.length })
      }),
      readRecord: () => null,
      readBot: () => ({ id: 'b1', name: 'B' }),
      resolveBotAllowedTiers
    }
  } as unknown as PelagoDirectSession
}

const command = {
  clientMessageId: 'c',
  turnId: 'compact:c',
  identity: { provider: 'orca' as const, clientMessageId: 'c-turn' },
  resultIdentity: { provider: 'orca' as const, clientMessageId: 'c-result' },
  running: {
    kind: 'turn' as const,
    turnId: 'compact:c',
    state: 'running' as const,
    userItemId: 'u',
    startedAt: 1
  }
}

describe('Direct compaction tier ceiling', () => {
  let root: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-compact-tier-'))
    pick.mockReset().mockResolvedValue(null)
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('manual compaction passes the resolved tiers', async () => {
    await runPelagoDirectManualCompaction(manualSession(async () => TIERS), command, {
      storageRoot: root
    })
    expectTiersPassed()
  })

  it('manual compaction drops to economy when the tiers cannot be resolved', async () => {
    const failing = manualSession(async () => {
      throw new Error('policy store down')
    })
    await runPelagoDirectManualCompaction(failing, command, { storageRoot: root })
    expectTiersPassed()
  })

  it('per-iteration compaction passes the turn tiers', async () => {
    await applyDirectIterationCompaction({
      params: {
        sessionId: 'tier-iteration',
        botId: 'b1',
        allowedTiers: TIERS,
        compactionStorageRoot: root,
        maxContextBytes: 8_000,
        signal: new AbortController().signal,
        modelFabricService: { completeIrText: vi.fn() }
      } as unknown as PelagoDirectTurnParams,
      activeModelId: 'm',
      secrets: [],
      messages: longHistory(),
      iteration: 1,
      activeWindowTokens: 8_000,
      iterSystem: [],
      iterTools: [],
      pinnedCurrentTurnIndex: 12,
      emittedLiveCompaction: false
    })
    expectTiersPassed()
  })

  it('emergency overflow compaction passes the turn tiers', async () => {
    await applyEmergencyOverflowCompaction({
      sessionId: 'tier-emergency',
      botId: 'b1',
      allowedTiers: TIERS,
      messages: longHistory(),
      pinnedCurrentTurnIndex: 12,
      liveTurnTokenBudget: 4_000,
      digestMaxBytes: 2_048,
      retryIndex: 1,
      storageRoot: root
    })
    expectTiersPassed()
  })
})
