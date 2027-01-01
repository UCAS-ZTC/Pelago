// @vitest-environment happy-dom
// UI rendering, Copy, Read Aloud, Scroll-to-top, safe untrusted markdown, accessibility,
// and detached "Continuing:" jump-chip tests for colleague-reply threads.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { NativeChatMarkdownImageOwnerContext } from '../../media/images/native-chat-markdown-image-owner'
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
const LOCAL_IMAGE_OWNER = {
  sessionId: 'sess-1',
  isVisible: true,
  fileLinkContext: {
    worktreeId: 'wt-1',
    worktreePath: '/workspace',
    runtimeEnvironmentId: null
  },
  runtimeContext: {
    target: { kind: 'local' as const },
    worktreeId: 'wt-1',
    worktreePath: '/workspace'
  }
}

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

    // Without real vertical overflow (scrollHeight === clientHeight), no Show more button appears (Item 9).
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()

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

  it('shows Show more ONLY when rendered height actually overflows (never by char count) (Item 9)', () => {
    const scrollHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(60)
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(60)

    const longButFitsThread: NativeChatColleagueThread = {
      ...buildThread(),
      entries: [
        {
          kind: 'quote',
          quote: {
            quoteKey: 'u1:D-fit',
            refId: 'D-fit',
            colleagueBotId: 'bot-analyst',
            colleagueName: 'Data Analyst',
            botAvatar: null,
            badge: 'reply',
            body: 'A'.repeat(240),
            timestamp: T0 + 90_000,
            sourceMessageId: 'w-fit'
          }
        }
      ],
      pending: []
    }
    const { unmount } = render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={longButFitsThread}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    unmount()

    scrollHeightSpy.mockReturnValue(132)
    clientHeightSpy.mockReturnValue(60)
    const baseQuoteEntry = longButFitsThread.entries[0]
    if (!baseQuoteEntry || baseQuoteEntry.kind !== 'quote') {
      throw new Error('Expected quote entry')
    }
    const overflowingThread: NativeChatColleagueThread = {
      ...longButFitsThread,
      entries: [
        {
          kind: 'quote',
          quote: {
            ...baseQuoteEntry.quote,
            quoteKey: 'u1:D-overflow',
            body: 'Short words that wrap on a narrow pane.'
          }
        }
      ]
    }
    render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={overflowingThread}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    const toggle = screen.getByRole('button', { name: 'Show more' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
    scrollHeightSpy.mockRestore()
    clientHeightSpy.mockRestore()
  })

  it('blocks ALL remote images, links, videos, styles, map links, and bare URLs inside quotes with zero src/href/fetch (Item 7)', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const hostileBody = [
      '![Tracking Pixel](https://evil.example/pixel.png)',
      '<img src="https://evil.example/raw.png" alt="Raw Pic" />',
      '![](//evil.example/proto.png)',
      '![](data:image/png;base64,iVBORw0KGgo=)',
      'https://github.com/user-attachments/assets/12345678-1234-1234-1234-1234567890ab',
      '<video src="https://evil.example/v.mp4"></video>',
      '<audio src="https://evil.example/a.mp3"></audio>',
      '<iframe src="https://evil.example/embed"></iframe>',
      '<style>body { background: url(https://evil.example/bg.png); }</style>',
      '<div style="background:url(https://evil.example/inline.png)">Styled</div>',
      '[Map](https://maps.google.com/?q=30.2,120.1) geo:30.2,120.1',
      'Bare URL: https://evil.example/bare and www.evil.example/path',
      '```carousel\n![Slide](https://evil.example/slide.png)\n```'
    ].join('\n\n')

    const thread: NativeChatColleagueThread = {
      ...buildThread(),
      entries: [
        {
          kind: 'quote',
          quote: {
            quoteKey: 'u1:D-hostile',
            refId: 'D-hostile',
            colleagueBotId: 'bot-analyst',
            colleagueName: 'Data Analyst',
            botAvatar: null,
            badge: 'reply',
            body: hostileBody,
            timestamp: T0 + 90_000,
            sourceMessageId: 'w-hostile'
          }
        }
      ],
      pending: []
    }
    render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={thread}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    const region = screen.getByRole('region', { name: 'Reply from Data Analyst' })
    expect(region.querySelectorAll('[src]')).toHaveLength(0)
    expect(region.querySelectorAll('[href]')).toHaveLength(0)
    expect(
      region.querySelectorAll('a, img, video, audio, iframe, style, link, area, embed, object')
    ).toHaveLength(0)
    expect(region.querySelectorAll('[style]')).toHaveLength(0)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(region.textContent).toContain('Tracking Pixel [Image]')
    expect(region.textContent).toContain('Raw Pic [Image]')
    fetchSpy.mockRestore()
  })

  it('uses safe local image loader ONLY for verified local deliverable images when owner context exists (Item 7)', () => {
    const thread: NativeChatColleagueThread = {
      ...buildThread(),
      entries: [
        {
          kind: 'quote',
          quote: {
            quoteKey: 'u1:D-local-img',
            refId: 'D-local-img',
            colleagueBotId: 'bot-analyst',
            colleagueName: 'Data Analyst',
            botAvatar: null,
            badge: 'reply',
            body: '![Sales Chart](/workspace/deliverables/chart.png) and ![Remote](https://evil.example/a.png)',
            timestamp: T0 + 90_000,
            sourceMessageId: 'w-local-img'
          }
        }
      ],
      pending: []
    }
    const { rerender } = render(
      <TooltipProvider>
        <NativeChatMarkdownImageOwnerContext.Provider value={LOCAL_IMAGE_OWNER}>
          <MessageRow
            message={originMessage}
            colleagueThread={thread}
            endsResponse
            latestResponse
            expandSignal={false}
            onScrollMessageToTop={() => {}}
          />
        </NativeChatMarkdownImageOwnerContext.Provider>
      </TooltipProvider>
    )
    const region = screen.getByRole('region', { name: 'Reply from Data Analyst' })
    expect(
      region.querySelector('[aria-label="View image: Sales Chart"], [role="img"][aria-label="Sales Chart"]')
    ).not.toBeNull()
    // Remote image in the same quote stays inert while local deliverable uses the safe loader.
    const inertImages = region.querySelectorAll('[data-colleague-inert-image]')
    expect(inertImages).toHaveLength(1)
    expect(inertImages[0]!.textContent).toBe('Remote [Image]')
    expect(region.querySelectorAll('[src]')).toHaveLength(0)

    // Without a local runtime owner, even the local path stays inert.
    rerender(
      <TooltipProvider>
        <NativeChatMarkdownImageOwnerContext.Provider value={null}>
          <MessageRow
            message={originMessage}
            colleagueThread={thread}
            endsResponse
            latestResponse
            expandSignal={false}
            onScrollMessageToTop={() => {}}
          />
        </NativeChatMarkdownImageOwnerContext.Provider>
      </TooltipProvider>
    )
    const regionWithoutOwner = screen.getByRole('region', { name: 'Reply from Data Analyst' })
    expect(regionWithoutOwner.querySelectorAll('[data-colleague-inert-image]')).toHaveLength(2)
  })

  it('renders live continuation prose above its own tools and settles completed steps (Item 4)', () => {
    const step1: NativeChatMessage = {
      id: 'c-step-1',
      role: 'assistant',
      source: 'transcript',
      timestamp: T0 + 100_000,
      blocks: [
        { type: 'text', text: 'First step words.' },
        { type: 'tool-call', callId: 'call-1', name: 'Read', state: 'completed', input: { file_path: '/a.md' } },
        { type: 'tool-result', callId: 'call-1', output: 'ok' }
      ]
    }
    const step2: NativeChatMessage = {
      id: 'c-step-2',
      role: 'assistant',
      source: 'transcript',
      timestamp: T0 + 110_000,
      blocks: [
        { type: 'text', text: 'Latest step words.' },
        { type: 'tool-call', callId: 'call-2', name: 'Read', state: 'running', input: { file_path: '/b.md' } }
      ]
    }
    const thread: NativeChatColleagueThread = {
      originTurnKey: 'u1',
      originMessageId: 'a1',
      entries: [
        {
          kind: 'continuation',
          continuation: {
            turnKey: 'w1',
            message: step2,
            workMessages: [step1],
            messages: [step1, step2],
            answerMessageIds: ['c-step-2'],
            foldedToolMessageIds: ['c-step-2'],
            trailingRowId: 'c-step-2',
            timestamp: T0 + 110_000,
            activeTurnIsWorking: true,
            trailingRun: true,
            failedToolCount: 0
          }
        }
      ],
      pending: [],
      absorbedMessageIds: ['c-step-1', 'c-step-2'],
      addedWorkedSeconds: 0,
      hasFoldableWork: true,
      foldedFailedToolCount: 0
    }
    const { container } = render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={thread}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    // First step prose renders exactly ONCE (no duplication).
    expect(screen.getAllByText('First step words.')).toHaveLength(1)
    // Completed step is settled (never "live"), running step is live.
    const toolButtons = [...container.querySelectorAll('[data-native-chat-tool-run-state]')]
    expect(toolButtons.map((el) => el.getAttribute('data-native-chat-tool-run-state'))).toEqual([
      'settled',
      'live'
    ])
    // Latest step prose sits ABOVE its own tool row in DOM order.
    const latestProse = screen.getByText('Latest step words.')
    const latestTool = toolButtons[1]!
    expect(Boolean(latestProse.compareDocumentPosition(latestTool) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('renders superseded pointer, localized unanswered notice, and canceled gray line (Items 6, 8, 10)', () => {
    const thread: NativeChatColleagueThread = {
      originTurnKey: 'u1',
      originMessageId: 'a1',
      entries: [
        {
          kind: 'quote',
          quote: {
            quoteKey: 'u1:D-1',
            refId: 'D-1',
            colleagueBotId: 'b1',
            colleagueName: 'Alice',
            botAvatar: null,
            badge: 'failed',
            body: "Alice ended its turn without answering your question, so do it yourself or tell your owner that Alice couldn't take it.",
            timestamp: T0 + 10_000,
            sourceMessageId: 'w-1',
            superseded: true
          }
        },
        {
          kind: 'quote',
          quote: {
            quoteKey: 'u1:D-2',
            refId: 'D-2',
            colleagueBotId: 'b2',
            colleagueName: 'Bob',
            botAvatar: null,
            badge: 'failed',
            body: "Bob ended its turn without answering your question, so do it yourself or tell your owner that Bob couldn't take it.",
            timestamp: T0 + 20_000,
            sourceMessageId: 'w-2'
          }
        }
      ],
      pending: [],
      canceled: [
        {
          refId: 'D-3',
          colleagueBotId: 'b3',
          colleagueName: 'Carol',
          title: 'Draft report',
          sentAt: T0 + 5_000
        }
      ],
      absorbedMessageIds: ['w-1', 'w-2'],
      addedWorkedSeconds: 0,
      hasFoldableWork: false,
      foldedFailedToolCount: 0
    }
    const { container } = render(
      <TooltipProvider>
        <MessageRow
          message={originMessage}
          colleagueThread={thread}
          endsResponse
          latestResponse
          expandSignal={false}
          onScrollMessageToTop={() => {}}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-colleague-quote-superseded="true"]')?.textContent).toContain(
      'Corrected, see below'
    )
    const bobQuote = screen.getByRole('region', { name: 'Unfinished update from Bob' })
    expect(bobQuote.textContent).toContain('Not completed')
    expect(bobQuote.textContent).toContain('Bob did not answer this question.')
    expect(bobQuote.textContent).not.toContain('ended its turn without answering')
    expect(container.querySelector('[data-colleague-canceled="D-3"]')?.textContent).toContain(
      'Canceled, no longer waiting for Carol'
    )
  })
})
