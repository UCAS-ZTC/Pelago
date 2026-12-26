// Unit tests for W2-01 Pelago Direct manual one-click compaction (`capabilities.compact` + `runPelagoDirectManualCompaction`).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_DIRECT_AGENT } from './pelago-direct-agent-definition'
import {
  getSessionCalibrationState,
  resetSessionCalibrationStatesForTests
} from './pelago-direct-context-usage'
import { runPelagoDirectManualCompaction } from './pelago-direct-manual-compaction'
import type { PelagoDirectSession } from './pelago-direct-session-state'

afterEach(() => {
  resetSessionCalibrationStatesForTests()
})

describe('W2-01 Pelago Direct manual compaction', () => {
  it('advertises compact capability on PELAGO_DIRECT_AGENT', () => {
    expect(PELAGO_DIRECT_AGENT.capabilities.compact).toBe(true)
  })

  it('compacts journal history, updates calibration state, and settles command turn with compaction status', async () => {
    const appended: { identity: unknown; body: unknown }[] = []
    const publish = vi.fn()

    const fakeItems = Array.from({ length: 12 }, (_, idx) => ({
      itemId: `item-${idx}`,
      sequence: idx + 1,
      body: {
        kind: 'message' as const,
        role: idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
        text: `Turn ${idx} details ${'x'.repeat(2500)}`,
        blocks: []
      }
    }))

    const fakeSession = {
      closed: false,
      holdsDispatch: false,
      selected: new Map([['model', 'default']]),
      deps: {
        sessionId: 'sess-manual-compact-1',
        standingInstructions: 'You are a helpful assistant.',
        sink: {
          appendItem: (identity: unknown, body: unknown) => appended.push({ identity, body }),
          publish
        },
        reads: () => ({
          contextFloor: async () => null,
          visitItems: async (
            _options: unknown,
            visitor: (
              itemId: string,
              sequence: number,
              body: (typeof fakeItems)[number]['body'],
              attribution: undefined,
              item: (typeof fakeItems)[number]
            ) => void
          ) => {
            for (const item of fakeItems) {
              visitor(item.itemId, item.sequence, item.body, undefined, item)
            }
          },
          cursor: async () => ({ epoch: 'ep-1', sequence: fakeItems.length })
        }),
        readRecord: () => null,
        readBot: () => null,
        readGlobalDefaultModelFabric: () => null
      }
    } as unknown as PelagoDirectSession

    const admission = await runPelagoDirectManualCompaction(fakeSession, {
      clientMessageId: 'cmd-1',
      turnId: 'compact:cmd-1',
      identity: { provider: 'orca', clientMessageId: 'cmd-1-turn' },
      resultIdentity: { provider: 'orca', clientMessageId: 'cmd-1-result' },
      running: {
        kind: 'turn',
        turnId: 'compact:cmd-1',
        state: 'running',
        userItemId: 'u-1',
        startedAt: Date.now() - 10
      }
    })

    expect(admission).toEqual({ state: 'accepted', providerIdentity: null })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(appended).toHaveLength(2)
    expect((appended[0]!.body as { presentation?: string }).presentation).toBe('compaction')
    expect((appended[1]!.body as { state?: string }).state).toBe('completed')
    expect(getSessionCalibrationState('sess-manual-compact-1').compactionCount).toBe(1)
  })
})
