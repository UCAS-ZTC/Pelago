// @vitest-environment happy-dom
// Compares fast-scroll-to-top older-page prepend anchoring with colleagueReplies OFF vs ON.
import { act, cleanup, render } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatMessageSenderFields } from '../../../../../../shared/native-chat-message-sender-fields'
import {
  COLLEAGUE_ASK_FRAME_KIND,
  COLLEAGUE_ASK_FRAME_PROVIDER,
  COLLEAGUE_ASK_FRAME_TEXT
} from '../../../../../../shared/ztc-bots/pelago-colleague-ask-row'
import { DELEGATION_UPDATE_SOURCE } from '../../../../../../shared/ztc-bots/pelago-work-notice'
import {
  buildNativeChatTranscript,
  type NativeChatTranscriptSlot
} from '../../conversation/slots/native-chat-transcript-slots'
import {
  useNativeChatTranscriptWindow,
  type NativeChatTranscriptWindow
} from './use-native-chat-transcript-window'

const VIEWPORT_PX = 400
const T0 = 1_800_000_000_000
const EMPTY_MAP = new Map()
const EMPTY_SET = new Set<string>()

function plain(id: string, role: 'user' | 'assistant', text: string, seq: number): NativeChatMessage {
  return {
    id,
    role,
    source: 'transcript',
    timestamp: T0 + seq * 1_000,
    journalPosition: { sequence: seq, index: 0 },
    blocks: [{ type: 'text', text }]
  }
}

function askFrame(id: string, refId: string, seq: number): NativeChatMessage {
  const head = JSON.stringify({
    refId,
    kind: 'delegation',
    colleagueBotId: 'b1',
    colleagueName: 'Analyst',
    title: 'Q3 check',
    sentAt: T0 + seq * 1_000
  })
  return {
    id,
    role: 'system',
    source: 'transcript',
    timestamp: T0 + seq * 1_000,
    journalPosition: { sequence: seq, index: 0 },
    blocks: [
      {
        type: 'text',
        text: COLLEAGUE_ASK_FRAME_TEXT,
        providerFrame: {
          provider: COLLEAGUE_ASK_FRAME_PROVIDER,
          kind: COLLEAGUE_ASK_FRAME_KIND,
          payload: { head, byteLength: head.length, digest: 'paging', truncated: false }
        }
      }
    ]
  }
}

function wake(id: string, refId: string, seq: number): NativeChatMessage {
  const body = {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [
      {
        type: 'text' as const,
        text: `[Pelago Delegation REPORTED \u00b7 ${refId} \u00b7 Analyst]\nTask: Q3 check\n\n<<<\nQ3 grew 38%.\n>>>`
      }
    ],
    memorySource: DELEGATION_UPDATE_SOURCE
  }
  return {
    id,
    role: 'user',
    source: 'transcript',
    timestamp: T0 + seq * 1_000,
    journalPosition: { sequence: seq, index: 0 },
    blocks: body.blocks,
    ...nativeChatMessageSenderFields(body, 'user')
  }
}

function buildPageSlots(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly string[],
  colleagueEnabled: boolean
): NativeChatTranscriptSlot[] {
  return buildNativeChatTranscript({
    messages,
    turnKeys,
    liveTurnKey: undefined,
    receipts: EMPTY_MAP,
    turnStatuses: { active: null, completedByTurn: {} },
    turnDiffs: EMPTY_MAP,
    expandedTurnKeys: EMPTY_SET,
    isWorking: false,
    lifecycleWorking: false,
    colleagueReplies: { enabled: colleagueEnabled }
  }).slots
}

function makeBotChatScroller(totalSize: () => number, topInsetPx: number): {
  scroller: HTMLDivElement
  sizer: HTMLDivElement
} {
  const scroller = document.createElement('div')
  const sizer = document.createElement('div')
  scroller.append(sizer)
  let top = 0
  const max = (): number => Math.max(0, totalSize() + topInsetPx - VIEWPORT_PX)
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEWPORT_PX },
    offsetHeight: { get: () => VIEWPORT_PX },
    offsetWidth: { get: () => 800 },
    scrollHeight: { get: () => Math.max(totalSize() + topInsetPx, VIEWPORT_PX) },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, max()))
      }
    },
    scrollTo: {
      value: (options: ScrollToOptions) => {
        const previous = top
        scroller.scrollTop = options.top ?? top
        if (top !== previous) {
          scroller.dispatchEvent(new Event('scroll'))
        }
      }
    }
  })
  Object.defineProperties(sizer, {
    offsetTop: { get: () => topInsetPx },
    offsetParent: { get: () => scroller }
  })
  return { scroller, sizer }
}

function makePagingScenario() {
  const olderMessages: NativeChatMessage[] = []
  const olderTurnKeys: string[] = []
  let seq = 1
  for (let i = 0; i < 20; i += 1) {
    const u = `old-u-${i}`
    olderMessages.push(plain(u, 'user', `Old prompt ${i}`, seq++))
    olderTurnKeys.push(u)
    olderMessages.push(plain(`old-a-${i}`, 'assistant', `Old answer ${i}`, seq++))
    olderTurnKeys.push(u)
  }
  // Origin turn sits at the bottom of the older page.
  olderMessages.push(plain('origin-u', 'user', 'Ask Analyst to check Q3.', seq++))
  olderTurnKeys.push('origin-u')
  olderMessages.push(askFrame('origin-ask', 'D-seam-1', seq++))
  olderTurnKeys.push('origin-u')
  olderMessages.push(plain('origin-a', 'assistant', 'I asked Analyst to check Q3.', seq++))
  olderTurnKeys.push('origin-u')

  // Newer page starts with the colleague reply and continuation right at the seam.
  const newerMessages: NativeChatMessage[] = [
    wake('seam-w', 'D-seam-1', seq++),
    plain('seam-a', 'assistant', 'Analyst confirmed Q3 grew 38%.', seq++)
  ]
  const newerTurnKeys: string[] = ['seam-w', 'seam-w']
  for (let i = 0; i < 25; i += 1) {
    const u = `new-u-${i}`
    newerMessages.push(plain(u, 'user', `New prompt ${i}`, seq++))
    newerTurnKeys.push(u)
    newerMessages.push(plain(`new-a-${i}`, 'assistant', `New answer ${i}`, seq++))
    newerTurnKeys.push(u)
  }
  return {
    newerMessages,
    newerTurnKeys,
    allMessages: [...olderMessages, ...newerMessages],
    allTurnKeys: [...olderTurnKeys, ...newerTurnKeys]
  }
}

function mountPagingHarness(initialSlots: readonly NativeChatTranscriptSlot[], topInsetPx = 40) {
  const frames: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    frames.push(cb)
    return frames.length
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  const runFrames = () => {
    for (let i = 0; i < 20 && frames.length > 0; i += 1) {
      act(() => {
        for (const cb of frames.splice(0)) {
          cb(0)
        }
      })
    }
  }
  const view: { current: NativeChatTranscriptWindow | null } = { current: null }
  const { scroller, sizer } = makeBotChatScroller(() => view.current?.totalSize ?? 0, topInsetPx)
  function Harness({ slots }: { slots: readonly NativeChatTranscriptSlot[] }) {
    const scrollRef = useRef<HTMLDivElement | null>(scroller)
    view.current = useNativeChatTranscriptWindow({
      scrollRef,
      slots,
      isVisible: true,
      revealIndex: -1,
      transcriptKey: 'bot-chat'
    })
    useLayoutEffect(() => {
      view.current?.sizerRef(sizer)
    }, [])
    return null
  }
  const { rerender } = render(<Harness slots={initialSlots} />)
  runFrames()
  return {
    scroller,
    view,
    runFrames,
    rerender: (slots: readonly NativeChatTranscriptSlot[]) => {
      rerender(<Harness slots={slots} />)
      runFrames()
    },
    rowTopInViewport: (key: string): number | undefined => {
      const item = view.current?.virtualItems.find((entry) => String(entry.key) === key)
      return item ? item.start - scroller.scrollTop : undefined
    }
  }
}

describe('fast scroll to top while older page loads (colleagueReplies OFF vs ON)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('keeps the reader anchored at the seam (not flung to scrollTop=0) when topInset > 0 and page boundary merges colleague reply', () => {
    const scenario = makePagingScenario()
    const offBefore = buildPageSlots(scenario.newerMessages, scenario.newerTurnKeys, false)
    const offAfter = buildPageSlots(scenario.allMessages, scenario.allTurnKeys, false)
    const onBefore = buildPageSlots(scenario.newerMessages, scenario.newerTurnKeys, true)
    const onAfter = buildPageSlots(scenario.allMessages, scenario.allTurnKeys, true)

    // Baseline OFF: reader at top (scrollTop = 0), older page prepends -> new-u-0 stays in place.
    const harnessOff = mountPagingHarness(offBefore, 40)
    const offBeforeTop = harnessOff.rowTopInViewport('new-u-0')
    expect(offBeforeTop).toBeDefined()
    harnessOff.rerender(offAfter)
    expect(harnessOff.scroller.scrollTop).toBeGreaterThan(500)
    expect(harnessOff.rowTopInViewport('new-u-0')).toBe(offBeforeTop)
    cleanup()

    // Feature ON: seam-w and seam-a merge into origin-a -> reader MUST stay near the seam, NOT scrollTop=0!
    const harnessOn = mountPagingHarness(onBefore, 40)
    const onBeforeTop = harnessOn.rowTopInViewport('new-u-0')
    expect(onBeforeTop).toBeDefined()
    harnessOn.rerender(onAfter)
    expect(harnessOn.scroller.scrollTop).toBeGreaterThan(500)
    expect(harnessOn.rowTopInViewport('new-u-0')).toBe(onBeforeTop)
  })

  it('keeps the reader anchored when fast-wheeling upward to scrollTop=0 right as the older page lands', () => {
    const scenario = makePagingScenario()
    const onBefore = buildPageSlots(scenario.newerMessages, scenario.newerTurnKeys, true)
    const onAfter = buildPageSlots(scenario.allMessages, scenario.allTurnKeys, true)

    const harness = mountPagingHarness(onBefore, 40)
    // Start further down in the loaded page.
    act(() => {
      harness.scroller.scrollTop = 600
      harness.scroller.dispatchEvent(new Event('scroll'))
    })
    harness.runFrames()
    // Reader rapidly wheels all the way to top (scrollTop = 0) just before older page commits.
    act(() => {
      harness.scroller.scrollTop = 0
      harness.scroller.dispatchEvent(new Event('scroll'))
    })
    // Older page lands before a quiet settle frame!
    harness.rerender(onAfter)
    expect(harness.scroller.scrollTop).toBeGreaterThan(500)
    expect(harness.rowTopInViewport('new-u-0')).toBeDefined()
  })
})
