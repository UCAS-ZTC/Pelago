// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BOT_CONTEXT_NOTE_PRESENTATION } from '../../../../../../shared/bots/bot-context-note'
import { backgroundTaskJournalBody } from '../../../../../../shared/native-chat/input/task-lists/native-chat-background-task-row'
import type {
  NativeChatBackgroundTaskBlock,
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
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
    expect(failedBadge?.textContent).toContain('1 not completed')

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

function buildAntigravityBackgroundCommandTurnMessages(): NativeChatMessage[] {
  const commands = [
    'pelago bot governance matrix',
    'pelago bot org tree',
    'pelago bot list',
    'pelago bot inspect lead',
    'pelago bot group list',
    'pelago bot connectors',
    'pelago bot channels',
    'pelago bot memory list'
  ]
  const notice: NativeChatMessage = {
    id: 'notice-soul',
    role: 'system',
    timestamp: 1001,
    source: 'transcript',
    blocks: [
      {
        type: 'text',
        text: 'Updated soul applied · Memory edited outside this chat',
        presentation: BOT_CONTEXT_NOTE_PRESENTATION,
        botContext: { botId: 'bot-1', changed: ['soul', 'memory'] }
      }
    ]
  }
  const commandMessages: NativeChatMessage[] = commands.map((command, idx) => {
    const failed = command === 'pelago bot connectors'
    const block: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: `acp-cmd-${idx}`,
      parentToolUseId: `acp-cmd-${idx}`,
      kind: 'command',
      label: command,
      state: failed ? 'blocked' : 'done',
      startedAt: 1100 + idx * 1000,
      settledAt: 1600 + idx * 1000,
      ...(failed ? { error: 'Command exited with code 1' } : { summary: 'ok' })
    }
    const body = backgroundTaskJournalBody(block)
    return {
      id: `acp-cmd-${idx}`,
      role: body.role,
      timestamp: 1100 + idx * 1000,
      source: 'transcript',
      blocks: body.blocks
    }
  })
  return [
    {
      id: 'u-acp',
      role: 'user',
      timestamp: 1000,
      source: 'transcript',
      blocks: [{ type: 'text', text: '巡检团队治理与连接器' }]
    },
    notice,
    ...commandMessages,
    {
      id: 'a-acp',
      role: 'assistant',
      timestamp: 45_000,
      source: 'transcript',
      blocks: [{ type: 'text', text: '全部巡检完成，connectors 有 1 项异常。' }]
    }
  ]
}

function CustomTurnHarness({
  messages,
  turnKey,
  workedSeconds
}: {
  messages: NativeChatMessage[]
  turnKey: string
  workedSeconds: number
}): React.JSX.Element {
  const [expandedTurnIds, setExpandedTurnIds] = useState<Set<string>>(() => new Set())
  const slots = buildNativeChatTranscriptSlots({
    messages,
    turnKeys: messages.map(() => turnKey),
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: { [turnKey]: { startedAt: 1000, thinking: false, workedSeconds } }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: expandedTurnIds,
    isWorking: false,
    lifecycleWorking: false
  })
  const context: NativeChatTranscriptRowContext = {
    expandSignal: false,
    revealedDiff: null,
    taskListPredecessors: new Map(),
    expandedTurnIds,
    onToggleExpandedTurn: (key) =>
      setExpandedTurnIds((prev) => {
        const next = new Set(prev)
        if (next.has(key)) {
          next.delete(key)
        } else {
          next.add(key)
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

describe('Settled-turn Antigravity ACP background-task command folding', () => {
  it('folds all 8 settled command rows behind the top-left caret with failed badge, keeps notice + final prose visible, and expands cleanly', () => {
    render(
      <CustomTurnHarness
        messages={buildAntigravityBackgroundCommandTurnMessages()}
        turnKey="u-acp"
        workedSeconds={44}
      />
    )

    // Notice and final prose remain visible while collapsed.
    expect(screen.getByText(/Updated soul applied/)).toBeTruthy()
    expect(screen.getByText(/全部巡检完成，connectors 有 1 项异常。/)).toBeTruthy()
    // All 8 command rows are hidden while collapsed.
    expect(screen.queryByText('pelago bot governance matrix')).toBeNull()
    expect(screen.queryByText('pelago bot connectors')).toBeNull()
    expect(screen.queryByText('pelago bot memory list')).toBeNull()

    const statusButton = document.querySelector<HTMLButtonElement>(
      'button[data-native-chat-turn-status="settled"]'
    )
    expect(statusButton).not.toBeNull()
    expect(statusButton?.getAttribute('aria-expanded')).toBe('false')
    const failedBadge = document.querySelector('[data-native-chat-turn-failed-tools="1"]')
    expect(failedBadge).not.toBeNull()

    // Expanding reveals all 8 command rows and clears the collapsed badge.
    fireEvent.click(statusButton!)
    expect(statusButton?.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('pelago bot governance matrix')).toBeTruthy()
    expect(screen.getByText('pelago bot connectors')).toBeTruthy()
    expect(screen.getByText('pelago bot memory list')).toBeTruthy()
    expect(document.querySelector('[data-native-chat-turn-failed-tools]')).toBeNull()

    // Re-collapsing hides all 8 command rows again and restores the badge.
    fireEvent.click(statusButton!)
    expect(statusButton?.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('pelago bot governance matrix')).toBeNull()
    expect(screen.queryByText('pelago bot connectors')).toBeNull()
    expect(document.querySelector('[data-native-chat-turn-failed-tools="1"]')).not.toBeNull()
  })

  it('hides settled command background tasks on a mixed prose row while keeping prose, running commands, and agent tasks visible', () => {
    const runningCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-running',
      kind: 'command',
      label: 'pnpm dev',
      state: 'working'
    }
    const agentTask: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'agent-bg',
      kind: 'agent',
      label: 'Background reviewer',
      state: 'done'
    }
    const settledCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-settled',
      parentToolUseId: 'cmd-settled',
      kind: 'command',
      label: 'pelago bot inspect lead',
      state: 'blocked',
      error: 'exit 1'
    }
    const messages: NativeChatMessage[] = [
      {
        id: 'u-mix',
        role: 'user',
        timestamp: 1000,
        source: 'transcript',
        blocks: [{ type: 'text', text: 'Run checks' }]
      },
      {
        id: 'running-row',
        role: 'system',
        timestamp: 1100,
        source: 'transcript',
        blocks: backgroundTaskJournalBody(runningCmd).blocks
      },
      {
        id: 'agent-row',
        role: 'system',
        timestamp: 1200,
        source: 'transcript',
        blocks: backgroundTaskJournalBody(agentTask).blocks
      },
      {
        id: 'a-mix',
        role: 'assistant',
        timestamp: 2000,
        source: 'transcript',
        blocks: [{ type: 'text', text: 'Mixed answer prose stays visible.' }, settledCmd]
      }
    ]

    render(<CustomTurnHarness messages={messages} turnKey="u-mix" workedSeconds={12} />)

    // Prose, running command, and background agent stay visible; settled command on the mixed row is hidden.
    expect(screen.getByText(/Mixed answer prose stays visible\./)).toBeTruthy()
    expect(screen.getByText('pnpm dev')).toBeTruthy()
    expect(screen.getByText('Background reviewer')).toBeTruthy()
    expect(screen.queryByText('pelago bot inspect lead')).toBeNull()
    expect(document.querySelector('[data-native-chat-turn-failed-tools="1"]')).not.toBeNull()

    // Expanding reveals the settled command on the mixed row.
    const statusButton = document.querySelector<HTMLButtonElement>(
      'button[data-native-chat-turn-status="settled"]'
    )
    fireEvent.click(statusButton!)
    expect(screen.getByText('pelago bot inspect lead')).toBeTruthy()
    expect(document.querySelector('[data-native-chat-turn-failed-tools]')).toBeNull()
  })
})
