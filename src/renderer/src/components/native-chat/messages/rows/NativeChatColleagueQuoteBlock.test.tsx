// @vitest-environment happy-dom
// UI rendering, Copy, Read Aloud, Scroll-to-top, safe untrusted markdown, accessibility,
// and detached "Continuing:" jump-chip tests for colleague-reply threads.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { MessageRow } from './NativeChatMessageRow'
import { nativeChatSlotCopyText } from '../actions/native-chat-message-copy-text'
import type { NativeChatMessageSlot } from '../../conversation/slots/native-chat-transcript-slots'
import type {
  NativeChatColleagueOriginLink,
  NativeChatColleagueThread
} from '../../conversation/slots/native-chat-colleague-thread-types'

const synthesizeCloudTtsMock = vi.fn<
  (req: { text: string }, target?: unknown) => Promise<{ ok: true; audioBase64: string; mimeType: string }>
>(async () => ({
  ok: true as const,
  audioBase64: '',
  mimeType: 'audio/mpeg'
}))

vi.mock('@/components/speech/pelago-tts-client', () => ({
  synthesizeCloudTts: (req: { text: string }, target?: unknown) =>
    synthesizeCloudTtsMock(req, target)
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  useBotsEnabled: () => false
}))

const writeClipboardMock = vi.fn<(text: string) => Promise<void>>(async () => {})

beforeEach(() => {
  synthesizeCloudTtsMock.mockClear()
  writeClipboardMock.mockClear()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { ui: { writeClipboardText: writeClipboardMock } }
  })
})

afterEach(cleanup)

const T0 = 1_800_000_000_000

const originMessage: NativeChatMessage = {
  id: 'a1',
  role: 'assistant',
  source: 'transcript',
  timestamp: T0,
  blocks: [{ type: 'text', text: 'I asked Data Analyst to check Q3 growth.' }]
}

const continuationMessage: NativeChatMessage = {
  id: 'a2',
  role: 'assistant',
  source: 'transcript',
  timestamp: T0 + 120_000,
  blocks: [{ type: 'text', text: 'Confirmed: Q3 grew 38% QoQ after the Sept 4 launch.' }]
}

const longBody = [
  'Line 1: Q3 net-new users grew 38% QoQ across all markets.',
  'Line 2: September added 64k signups after the referral launch.',
  'Line 3: Day-7 retention climbed from 31% to 39%.',
  'Line 4: Enterprise pipeline expanded 1.8x in the final two weeks.',
  'Line 5: See [untrusted external](https://evil.example/phish) and [local](file:///etc/passwd).'
].join('\n')

function buildThread(): NativeChatColleagueThread {
  return {
    originTurnKey: 'u1',
    originMessageId: 'a1',
    entries: [
      {
        kind: 'quote',
        quote: {
          quoteKey: 'u1:D-q3',
          refId: 'D-q3',
          colleagueBotId: 'bot-analyst',
          colleagueName: 'Data Analyst',
          botAvatar: null,
          badge: 'reply',
          body: longBody,
          timestamp: T0 + 90_000,
          sourceMessageId: 'w1'
        }
      },
      {
        kind: 'continuation',
        continuation: {
          turnKey: 'w1',
          message: continuationMessage,
          workMessages: [
            {
              id: 't-work',
              role: 'assistant',
              source: 'transcript',
              timestamp: T0 + 100_000,
              blocks: [
                {
                  type: 'tool-call',
                  name: 'Read',
                  state: 'completed',
                  input: { file_path: '/workspace/q3-report.md' }
                },
                { type: 'tool-result', output: 'read ok' }
              ]
            }
          ],
          timestamp: T0 + 120_000,
          activeTurnIsWorking: false,
          trailingRun: false,
          failedToolCount: 0
        }
      }
    ],
    pending: [
      {
        refId: 'D-infra',
        colleagueBotId: 'bot-infra',
        colleagueName: 'Infra Ops',
        title: 'Check quota',
        sentAt: T0 + 10_000
      }
    ],
    absorbedMessageIds: ['w1', 't-work', 'a2'],
    addedWorkedSeconds: 43,
    hasFoldableWork: true,
    foldedFailedToolCount: 0
  }
}

describe('NativeChatColleagueQuoteBlock & merged assistant row', () => {
  it('renders quote block, expand/collapse toggle, waiting row, safe inert links, and a11y labels', () => {
    const thread = buildThread()
    const { container } = render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={thread}
          turnExpanded={false}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )

    // Accessible quote region labeled with colleague name.
    const region = screen.getByRole('region', { name: 'Reply from Data Analyst' })
    expect(region).toBeTruthy()
    expect(region.textContent).toContain('Data Analyst')
    expect(region.textContent).toContain('Reply')

    // Untrusted links render as inert text — zero <a> elements inside the quote block.
    expect(region.querySelectorAll('a')).toHaveLength(0)
    expect(region.textContent).toContain('untrusted external')
    expect(region.textContent).not.toContain('Next actions')
    expect(region.textContent).not.toContain('Deliverable Check Record')

    // Long quote collapses to 3 lines with Show more / Show less toggle.
    const toggle = screen.getByRole('button', { name: 'Show more' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe(
      'true'
    )

    // Waiting colleague shows subtle status row and continuation shows "After reply" label.
    expect(screen.getByRole('status').textContent).toContain('Waiting for Infra Ops to reply')
    expect(container.querySelector('[data-colleague-after-reply="w1"]')?.textContent).toContain(
      'After reply'
    )
    // Collapsed turn hides continuation work until expanded.
    expect(container.querySelector('[data-colleague-continuation-work="w1"]')).toBeNull()
  })

  it('reveals merged continuation work, and words said between steps, when origin turn is expanded', () => {
    const built = buildThread()
    const between: NativeChatMessage = {
      ...continuationMessage,
      id: 'a-between',
      blocks: [{ type: 'text', text: 'First I compare both tables.' }]
    }
    const thread: NativeChatColleagueThread = {
      ...built,
      entries: built.entries.map((entry) =>
        entry.kind === 'continuation'
          ? {
              ...entry,
              continuation: {
                ...entry.continuation,
                workMessages: [...entry.continuation.workMessages, between]
              }
            }
          : entry
      )
    }
    const { container } = render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={thread}
          turnExpanded
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    const work = container.querySelector('[data-colleague-continuation-work="w1"]')
    expect(work?.textContent).toContain('First I compare both tables.')
  })

  it('Copy, Read Aloud, and Scroll to top act on the entire merged message', () => {
    const thread = buildThread()
    const onScrollTop = vi.fn()
    render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={thread}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={onScrollTop}
        />
      </TooltipProvider>
    )

    // Copy button copies initial text + quoted colleague reply + continuation.
    const copyBtn = screen.getByRole('button', { name: /copy/i })
    fireEvent.click(copyBtn)
    expect(writeClipboardMock).toHaveBeenCalledTimes(1)
    const copied = String(writeClipboardMock.mock.calls[0]?.[0] ?? '')
    expect(copied).toContain('I asked Data Analyst to check Q3 growth.')
    expect(copied).toContain('> Data Analyst (Reply):')
    expect(copied).toContain('Q3 net-new users grew 38% QoQ')
    expect(copied).toContain('Confirmed: Q3 grew 38% QoQ after the Sept 4 launch.')

    // Context-menu slot copy helper matches the same whole-message copy text.
    const slot: NativeChatMessageSlot = {
      kind: 'message',
      message: originMessage,
      turnKey: 'u1',
      activeTurnIsWorking: false,
      trailingRun: false,
      receipt: undefined,
      status: undefined,
      folded: false,
      drawsMessage: true,
      turnFolds: false,
      turnDiff: undefined,
      colleagueThread: thread,
      estimatedHeight: 200
    }
    expect(nativeChatSlotCopyText([slot], 'a1')).toBe(copied)

    // Read Aloud receives natural merged speech narration.
    const readAloudBtn = screen.getByRole('button', { name: /read aloud|朗读/i })
    fireEvent.click(readAloudBtn)
    expect(synthesizeCloudTtsMock).toHaveBeenCalledTimes(1)
    const spoken = synthesizeCloudTtsMock.mock.calls[0]?.[0]?.text ?? ''
    expect(spoken).toContain('I asked Data Analyst to check Q3 growth.')
    expect(spoken).toContain('Reply from Data Analyst:')
    expect(spoken).toContain('Confirmed: Q3 grew 38% QoQ after the Sept 4 launch.')

    // Scroll to top acts on the merged origin container.
    fireEvent.click(screen.getByRole('button', { name: 'Scroll this message to top' }))
    expect(onScrollTop).toHaveBeenCalledTimes(1)
  })

  it('renders clickable Continuing chip on detached continuation and jumps to origin message', () => {
    const onJump = vi.fn()
    const link: NativeChatColleagueOriginLink = {
      originTurnKey: 'u1',
      originMessageId: 'a1',
      preview: 'I asked Data Analyst to check\u2026'
    }
    render(
      <TooltipProvider>
        <MessageRow
          message={continuationMessage}
          colleagueOriginLink={link}
          onJumpToMessage={onJump}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    const chip = screen.getByRole('button', {
      name: 'Jump to original message: I asked Data Analyst to check\u2026'
    })
    expect(chip.textContent).toContain('Continuing:')
    expect(chip.textContent).toContain('I asked Data Analyst to check\u2026')
    fireEvent.click(chip)
    expect(onJump).toHaveBeenCalledWith('a1')
  })
})
