// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatBlock, NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { buildNativeChatTranscriptSlots } from '../../conversation/slots/native-chat-transcript-slots'
import {
  NativeChatTranscriptRow,
  type NativeChatTranscriptRowContext
} from './NativeChatTranscriptRow'

afterEach(() => {
  cleanup()
})

function buildAntigravityMixedTurnMessages(): NativeChatMessage[] {
  const commands = [
    'pelago bot org tree',
    'pelago bot list',
    'pelago bot group list',
    'pelago bot connectors',
    'pelago bot channels',
    'pelago bot memory list',
    'pelago bot delegation list'
  ]
  const blocks: NativeChatBlock[] = []
  commands.forEach((command, idx) => {
    const failed = command === 'pelago bot connectors'
    blocks.push({
      type: 'tool-call',
      callId: `call-${idx}`,
      name: 'Bash',
      input: { command },
      state: failed ? 'failed' : 'completed'
    })
    blocks.push({
      type: 'tool-result',
      callId: `call-${idx}`,
      output: failed ? 'Command failed: exit code 1' : 'ok',
      ...(failed ? { isError: true } : {})
    })
  })
  blocks.push({ type: 'text', text: '直接执行：组织巡检与连接状态已汇总完成。' })
  return [
    {
      id: 'u-1',
      role: 'user',
      timestamp: 1000,
      source: 'transcript',
      blocks: [{ type: 'text', text: '帮我巡检一下团队状态' }]
    },
    {
      id: 'a-1',
      role: 'assistant',
      timestamp: 2000,
      source: 'transcript',
      blocks
    }
  ]
}

function Harness({ working }: { working: boolean }): React.JSX.Element {
  const [expandedTurnIds, setExpandedTurnIds] = useState<Set<string>>(() => new Set())
  const messages = buildAntigravityMixedTurnMessages()
  const slots = buildNativeChatTranscriptSlots({
    messages,
    turnKeys: ['u-1', 'u-1'],
    liveTurnKey: working ? 'u-1' : undefined,
    receipts: new Map(),
    turnStatuses: {
      active: working ? { startedAt: 1000, thinking: false, workedSeconds: null } : null,
      completedByTurn: working ? {} : { 'u-1': { startedAt: 1000, thinking: false, workedSeconds: 39 } }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: expandedTurnIds,
    isWorking: working,
    lifecycleWorking: false
  })
  const context: NativeChatTranscriptRowContext = {
    expandSignal: false,
    revealedDiff: null,
    taskListPredecessors: new Map(),
    expandedTurnIds,
    onToggleExpandedTurn: (turnKey) =>
      setExpandedTurnIds((prev) => {
        const next = new Set(prev)
        if (next.has(turnKey)) {
          next.delete(turnKey)
        } else {
          next.add(turnKey)
        }
        return next
      }),
    onScrollMessageToTop: vi.fn(),
    readerAtEnd: () => true,
    onRevealDiff: vi.fn()
  }
  return (
    <TooltipProvider>
      <div>
        {slots.map((slot, idx) => (
          <NativeChatTranscriptRow
            key={slot.kind === 'message' ? slot.message.id : `sub-${idx}`}
            slot={slot}
            context={context}
          />
        ))}
      </div>
    </TooltipProvider>
  )
}

describe('Settled-turn mixed tool+prose folding (Antigravity single-row 7-tool turn)', () => {
  it('folds all 7 inline tools behind the top-left caret with failed badge, toggles expand/collapse cleanly, and keeps final prose visible', () => {
    render(<Harness working={false} />)

    // Final prose answer stays visible while collapsed.
    expect(screen.getByText(/直接执行：组织巡检与连接状态已汇总完成。/)).toBeTruthy()
    // All 7 tool executions are folded away while collapsed.
    expect(document.querySelector('[data-native-chat-tool-run-state]')).toBeNull()
    expect(screen.queryByText(/pelago bot org tree/)).toBeNull()
    expect(screen.queryByText(/pelago bot connectors/)).toBeNull()

    // Top-left status bar offers caret disclosure AND shows the 1 failed tool badge.
    const statusButton = document.querySelector<HTMLButtonElement>(
      'button[data-native-chat-turn-status="settled"]'
    )
    expect(statusButton).not.toBeNull()
    expect(statusButton?.getAttribute('aria-expanded')).toBe('false')
    const failedBadge = document.querySelector('[data-native-chat-turn-failed-tools="1"]')
    expect(failedBadge).not.toBeNull()
    expect(failedBadge?.textContent).toContain('1 failed')

    // Clicking the top-left caret expands the 7-tool run and hides the collapsed-only badge.
    fireEvent.click(statusButton!)
    expect(statusButton?.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[data-native-chat-tool-run-state="settled"]')).not.toBeNull()
    expect(document.querySelector('[data-native-chat-turn-failed-tools]')).toBeNull()
    expect(screen.getByText(/直接执行：组织巡检与连接状态已汇总完成。/)).toBeTruthy()

    // Clicking again re-folds all 7 tools cleanly and restores the failed badge.
    fireEvent.click(statusButton!)
    expect(statusButton?.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-native-chat-tool-run-state]')).toBeNull()
    expect(document.querySelector('[data-native-chat-turn-failed-tools="1"]')).not.toBeNull()
    expect(screen.getByText(/直接执行：组织巡检与连接状态已汇总完成。/)).toBeTruthy()
  })

  it('keeps tool calls live and visible while the turn is still running', () => {
    render(<Harness working={true} />)

    expect(document.querySelector('[data-native-chat-turn-status="active"]')).not.toBeNull()
    expect(document.querySelector('[data-native-chat-tool-run-state]')).not.toBeNull()
    expect(document.querySelector('[data-native-chat-turn-failed-tools]')).toBeNull()
  })
})
