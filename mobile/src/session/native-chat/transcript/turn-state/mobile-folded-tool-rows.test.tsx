// Regression test for D104:
// Mobile turn disclosure must propagate `foldedTools` from `nativeChatTurnFold().foldedToolRows`
// onto settled answer rows carrying inline tool calls, and clear it when expanded via `onToggleTurn`.
import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { resolveMobileNativeChatRowProps } from '../projection/use-mobile-native-chat-row-props'
import { useMobileNativeChatTurnDisclosure } from './use-mobile-native-chat-turn-disclosure'

let renderer: ReactTestRenderer | null = null

afterEach(() => {
  act(() => {
    renderer?.unmount()
  })
  renderer = null
})

describe('mobile turn disclosure honors foldedToolRows for inline tools on answer rows (D104)', () => {
  it('marks settled answer row with foldedTools=true when collapsed and false after onToggleTurn', () => {
    const messages: NativeChatMessage[] = [
      {
        id: 'u1',
        role: 'user',
        source: 'transcript',
        timestamp: 1_000,
        blocks: [{ type: 'text', text: 'Check git status and summarize.' }]
      },
      {
        id: 'a1',
        role: 'assistant',
        source: 'transcript',
        timestamp: 2_000,
        blocks: [
          {
            type: 'tool-call',
            name: 'Bash',
            input: { command: 'git status' },
            callId: 'call-1',
            state: 'completed'
          },
          { type: 'text', text: 'Everything is clean.' }
        ]
      }
    ]

    let latestDisclosure: ReturnType<typeof useMobileNativeChatTurnDisclosure> | null = null
    function Harness() {
      latestDisclosure = useMobileNativeChatTurnDisclosure({
        messages,
        enabled: true,
        isWorking: false,
        settledTurns: new Map([
          ['u1', { startedAt: 1_000, workedSeconds: 2, verdict: 'success' }]
        ]),
        scopeKey: 'sess-mobile-fold-1'
      })
      return null
    }

    act(() => {
      renderer = create(createElement(Harness))
    })

    const collapsedRow = latestDisclosure!.resolveRow(1, messages[1]!) as {
      turnKey?: string
      turnExpanded: boolean
      foldedAway?: boolean
      foldedTools?: boolean
    }
    expect(collapsedRow.turnKey).toBe('u1')
    expect(collapsedRow.turnExpanded).toBe(false)
    expect(collapsedRow.foldedAway).toBeUndefined()
    expect(collapsedRow.foldedTools).toBe(true)

    const resolvedProps = resolveMobileNativeChatRowProps(1, messages[1]!, {
      resolveTurnRow: latestDisclosure!.resolveRow,
      rowKeyOf: (m) => m.id,
      runOwners: new Map(),
      taskListPredecessors: new Map(),
      unsentNotices: new Map(),
      unsentHostUpdates: new Set(),
      receipts: null,
      actionablePromptIds: undefined
    }) as { foldedTools?: boolean }
    expect(resolvedProps.foldedTools).toBe(true)

    // Toggling the turn expands inline tools again.
    act(() => {
      latestDisclosure!.onToggleTurn('u1')
    })
    const expandedRow = latestDisclosure!.resolveRow(1, messages[1]!) as {
      turnExpanded: boolean
      foldedTools?: boolean
    }
    expect(expandedRow.turnExpanded).toBe(true)
    expect(expandedRow.foldedTools).toBeFalsy()
  })
})
