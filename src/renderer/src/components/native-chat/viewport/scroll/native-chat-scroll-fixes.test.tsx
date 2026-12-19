// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { useRef, type PointerEvent as ReactPointerEvent, type UIEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nativeChatReaderScrollInputHandlers } from './native-chat-reader-scroll-input'
import { useNativeChatTranscriptScroll } from './use-native-chat-transcript-scroll'

const NOOP = (): void => {}
const RETURN_FALSE = (): boolean => false

function makeScroller(opts: {
  clientHeight?: number
  scrollHeight?: number
  scrollTop?: number
  top?: number
}): HTMLDivElement {
  const el = document.createElement('div')
  const clientHeight = opts.clientHeight ?? 400
  const scrollHeight = opts.scrollHeight ?? 2000
  const scrollTop = opts.scrollTop ?? scrollHeight - clientHeight
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true, configurable: true })
  el.getBoundingClientRect = () => new DOMRect(0, opts.top ?? 60, 600, clientHeight)
  document.body.append(el)
  return el
}

function makePointerEvent(
  currentTarget: HTMLDivElement,
  target: EventTarget,
  init: {
    pointerId?: number
    button?: number
    buttons?: number
    clientX?: number
    clientY?: number
  }
): ReactPointerEvent<HTMLDivElement> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: synthetic React pointer event subset used by scroll handlers.
  return {
    currentTarget,
    target,
    pointerId: init.pointerId ?? 1,
    button: init.button ?? 0,
    buttons: init.buttons ?? 1,
    clientX: init.clientX ?? 100,
    clientY: init.clientY ?? 200
  } as unknown as ReactPointerEvent<HTMLDivElement>
}

describe('native-chat scroll regression fixes (P1-3, P1-4, P1-5, P2-6)', () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges()
    cleanup()
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('P1-3: resumes deferred pin after pointerup even when initial RAFs expired during pointerdown', () => {
    const rafQueue: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(NOOP)
    const flushRaf = (): void => {
      const batch = rafQueue.splice(0)
      for (const cb of batch) {
        cb(performance.now())
      }
    }

    const scroller = makeScroller({ scrollTop: 1600 })
    const child = document.createElement('p')
    scroller.append(child)
    const content = document.createElement('div')
    const scrollToEnd = vi.fn()
    let api: ReturnType<typeof useNativeChatTranscriptScroll> | null = null

    function Harness({ itemCount }: { itemCount: number }) {
      const scrollRef = useRef<HTMLDivElement | null>(scroller)
      const contentRef = useRef<HTMLDivElement | null>(content)
      api = useNativeChatTranscriptScroll({
        scrollRef,
        contentRef,
        itemCount,
        isWorking: true,
        showsTailRow: false,
        isVisible: true,
        alignToViewportTop: RETURN_FALSE,
        isAlignPending: RETURN_FALSE,
        scrollToEnd,
        restoreScrollOffset: NOOP,
        consumeProgrammaticScroll: RETURN_FALSE,
        reconcileReaderScroll: NOOP,
        transcriptKey: 'chat-p1-3'
      })
      return null
    }

    const view = render(<Harness itemCount={1} />)
    scrollToEnd.mockClear()

    act(() => {
      child.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }))
      api?.forwardedGesture({ kind: 'wheel', deltaY: -10, zoom: false })
      // Drain both RAF frames while pointer is still held down -> forwardedFrameRef becomes null.
      flushRaf()
      flushRaf()
    })

    // Streaming growth arrives while pointer is down; pin is deferred.
    view.rerender(<Harness itemCount={2} />)
    expect(scrollToEnd).not.toHaveBeenCalled()

    // Releasing pointer must reschedule expiration and flush the deferred pin (no deadlock).
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, buttons: 0 }))
      flushRaf()
      flushRaf()
    })
    expect(scrollToEnd).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('P1-4: self-heals stuck pointerDown on window pointermove(buttons=0) and clears on scrollToBottom(send)', () => {
    const scroller = makeScroller({ scrollTop: 1600 })
    const child = document.createElement('p')
    scroller.append(child)
    const content = document.createElement('div')
    const scrollToEnd = vi.fn()
    let api: ReturnType<typeof useNativeChatTranscriptScroll> | null = null

    function Harness({ itemCount }: { itemCount: number }) {
      const scrollRef = useRef<HTMLDivElement | null>(scroller)
      const contentRef = useRef<HTMLDivElement | null>(content)
      api = useNativeChatTranscriptScroll({
        scrollRef,
        contentRef,
        itemCount,
        isWorking: true,
        showsTailRow: false,
        isVisible: true,
        alignToViewportTop: RETURN_FALSE,
        isAlignPending: RETURN_FALSE,
        scrollToEnd,
        restoreScrollOffset: NOOP,
        consumeProgrammaticScroll: RETURN_FALSE,
        reconcileReaderScroll: NOOP,
        transcriptKey: 'chat-p1-4'
      })
      return null
    }

    const view = render(<Harness itemCount={1} />)
    scrollToEnd.mockClear()

    // Pointer down without pointerup -> deferred pin held until window pointermove with buttons=0.
    act(() => {
      child.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }))
    })
    view.rerender(<Harness itemCount={2} />)
    expect(scrollToEnd).not.toHaveBeenCalled()

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 0 }))
    })
    expect(scrollToEnd).toHaveBeenCalledTimes(1)

    // Stuck pointerdown again, followed by explicit scrollToBottom('send'): must NOT be aborted.
    scrollToEnd.mockClear()
    act(() => {
      child.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }))
      api?.scrollToBottom('send')
    })
    expect(scrollToEnd).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('P1-5: ignores button jitter, non-scrollable transcripts, horizontal pre scrollbars, and stale selections', () => {
    const onLeaveEnd = vi.fn()
    const handlers = nativeChatReaderScrollInputHandlers({
      onReaderScroll: NOOP,
      onLeaveEnd,
      onScrollGesture: NOOP
    })

    // 1. Interactive button jitter must not detach.
    const scroller = makeScroller({ scrollTop: 1600 })
    const btn = document.createElement('button')
    scroller.append(btn)
    handlers.onPointerDown?.(makePointerEvent(scroller, btn, { clientX: 100, clientY: 200 }))
    handlers.onPointerMove?.(makePointerEvent(scroller, btn, { clientX: 112, clientY: 200 }))
    handlers.onPointerUp?.(makePointerEvent(scroller, btn, { buttons: 0 }))
    expect(onLeaveEnd).not.toHaveBeenCalled()

    // 2. Non-scrollable transcript must not detach.
    const shortScroller = makeScroller({ clientHeight: 400, scrollHeight: 300, scrollTop: 0 })
    const shortP = document.createElement('p')
    shortP.textContent = 'Short text'
    shortScroller.append(shortP)
    handlers.onPointerDown?.(makePointerEvent(shortScroller, shortP, { clientX: 10, clientY: 20 }))
    handlers.onPointerMove?.(makePointerEvent(shortScroller, shortP, { clientX: 50, clientY: 20 }))
    expect(onLeaveEnd).not.toHaveBeenCalled()

    // 3. Horizontally scrollable <pre> drag must not detach.
    const pre = document.createElement('pre')
    pre.style.overflowX = 'auto'
    Object.defineProperty(pre, 'scrollWidth', { value: 1200, configurable: true })
    Object.defineProperty(pre, 'clientWidth', { value: 400, configurable: true })
    scroller.append(pre)
    handlers.onPointerDown?.(makePointerEvent(scroller, pre, { clientX: 50, clientY: 250 }))
    handlers.onPointerMove?.(makePointerEvent(scroller, pre, { clientX: 150, clientY: 250 }))
    expect(onLeaveEnd).not.toHaveBeenCalled()

    // 4. Bare 8px jitter on paragraph with no selection and not near top edge must not detach.
    const para = document.createElement('p')
    para.textContent = 'Selectable streaming content'
    scroller.append(para)
    handlers.onPointerDown?.(makePointerEvent(scroller, para, { clientX: 100, clientY: 300 }))
    handlers.onPointerMove?.(makePointerEvent(scroller, para, { clientX: 108, clientY: 300 }))
    expect(onLeaveEnd).not.toHaveBeenCalled()

    // 5. Real new text selection inside scrollable transcript DOES detach.
    const range = document.createRange()
    range.setStart(para.firstChild!, 0)
    range.setEnd(para.firstChild!, 10)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    handlers.onPointerMove?.(makePointerEvent(scroller, para, { clientX: 140, clientY: 300 }))
    expect(onLeaveEnd).toHaveBeenCalledTimes(1)
  })

  it('P1-5 & P2-6: does not detach on clicking a button with stale selection or on unattributed 32px layout shift', () => {
    const scroller = makeScroller({ scrollTop: 1600 })
    const para = document.createElement('p')
    para.textContent = 'Existing selected message'
    const btn = document.createElement('button')
    scroller.append(para, btn)
    const content = document.createElement('div')
    const onLeaveEnd = vi.fn()
    let api: ReturnType<typeof useNativeChatTranscriptScroll> | null = null

    function Harness() {
      const scrollRef = useRef<HTMLDivElement | null>(scroller)
      const contentRef = useRef<HTMLDivElement | null>(content)
      api = useNativeChatTranscriptScroll({
        scrollRef,
        contentRef,
        itemCount: 10,
        isWorking: true,
        showsTailRow: false,
        isVisible: true,
        alignToViewportTop: RETURN_FALSE,
        isAlignPending: RETURN_FALSE,
        scrollToEnd: NOOP,
        restoreScrollOffset: NOOP,
        consumeProgrammaticScroll: RETURN_FALSE,
        reconcileReaderScroll: NOOP,
        onLeaveEnd,
        transcriptKey: 'chat-p2-6'
      })
      return null
    }

    const view = render(<Harness />)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal UIEvent for scroll test.
    const fakeScroll = { nativeEvent: new Event('scroll') } as unknown as UIEvent<HTMLDivElement>

    // Seed previousGeometryRef at bottom (1600).
    act(() => {
      api?.onScroll(fakeScroll)
    })

    // Create an older selection BEFORE clicking the button.
    const range = document.createRange()
    range.setStart(para.firstChild!, 0)
    range.setEnd(para.firstChild!, 8)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    // Clicking button without changing selection must NOT detach.
    act(() => {
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }))
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, buttons: 0 }))
    })
    expect(onLeaveEnd).not.toHaveBeenCalled()

    // P2-6: Unattributed 32px upward scrollTop drift (layout shift, no input/pointer) must NOT detach.
    scroller.scrollTop = 1568
    act(() => {
      api?.onScroll(fakeScroll)
    })
    expect(onLeaveEnd).not.toHaveBeenCalled()

    // Same upward drift WITH corroborating pointerDownInsideRef DOES detach.
    act(() => {
      para.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }))
    })
    scroller.scrollTop = 1540
    act(() => {
      api?.onScroll(fakeScroll)
    })
    expect(onLeaveEnd).toHaveBeenCalledTimes(1)
    view.unmount()
  })
})
