// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  isMorphCoyoteGuarded,
  STOP_TO_SEND_CLICK_GUARD_MS,
  STOP_TO_SEND_ENTER_GUARD_MS,
  useNativeChatMorphCoyoteGuard,
  type NativeChatMorphCoyoteGuard
} from './native-chat-morph-coyote-guard'
import { NativeChatComposerActions } from '../controls/NativeChatComposerActions'
import { useNativeChatComposerSubmit } from './use-native-chat-composer-submit'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

describe('Stop -> Send morph coyote guard', () => {
  it('enforces exact 350ms pointer and 500ms keyboard windows in pure helper', () => {
    const endedAt = 10_000
    expect(isMorphCoyoteGuarded(null, 'pointer', endedAt)).toBe(false)
    expect(isMorphCoyoteGuarded(endedAt, 'pointer', endedAt)).toBe(true)
    expect(
      isMorphCoyoteGuarded(endedAt, 'pointer', endedAt + STOP_TO_SEND_CLICK_GUARD_MS - 1)
    ).toBe(true)
    expect(isMorphCoyoteGuarded(endedAt, 'pointer', endedAt + STOP_TO_SEND_CLICK_GUARD_MS)).toBe(
      false
    )
    expect(isMorphCoyoteGuarded(endedAt, 'keyboard', endedAt + STOP_TO_SEND_CLICK_GUARD_MS)).toBe(
      true
    )
    expect(
      isMorphCoyoteGuarded(endedAt, 'keyboard', endedAt + STOP_TO_SEND_ENTER_GUARD_MS - 1)
    ).toBe(true)
    expect(isMorphCoyoteGuarded(endedAt, 'keyboard', endedAt + STOP_TO_SEND_ENTER_GUARD_MS)).toBe(
      false
    )
  })

  it('arms 350ms click and 500ms Enter guard on isWorking true -> false and resets on scope change', () => {
    let latest!: NativeChatMorphCoyoteGuard
    function Harness({ isWorking, scopeKey }: { isWorking: boolean; scopeKey: string }) {
      latest = useNativeChatMorphCoyoteGuard(isWorking, scopeKey)
      return null
    }

    act(() => root.render(<Harness isWorking={true} scopeKey="s1" />))
    expect(latest.shouldBlock('pointer')).toBe(false)
    expect(latest.shouldBlock('keyboard')).toBe(false)

    // Turn finishes: Stop -> Send morph arms both guards.
    act(() => root.render(<Harness isWorking={false} scopeKey="s1" />))
    expect(latest.pointerGuarded).toBe(true)
    expect(latest.shouldBlock('pointer')).toBe(true)
    expect(latest.shouldBlock('keyboard')).toBe(true)

    // At 350ms: click guard lifts, keyboard Enter guard still holds until 500ms.
    act(() => vi.advanceTimersByTime(350))
    expect(latest.pointerGuarded).toBe(false)
    expect(latest.shouldBlock('pointer')).toBe(false)
    expect(latest.shouldBlock('keyboard')).toBe(true)

    // At 500ms: keyboard Enter guard lifts.
    act(() => vi.advanceTimersByTime(150))
    expect(latest.shouldBlock('keyboard')).toBe(false)

    // Switching scopes mid-guard clears immediately.
    act(() => root.render(<Harness isWorking={true} scopeKey="s1" />))
    act(() => root.render(<Harness isWorking={false} scopeKey="s1" />))
    expect(latest.shouldBlock('pointer')).toBe(true)
    act(() => root.render(<Harness isWorking={false} scopeKey="s2" />))
    expect(latest.shouldBlock('pointer')).toBe(false)
    expect(latest.shouldBlock('keyboard')).toBe(false)
  })

  it('blocks accidental click on morphed Send button in NativeChatComposerActions for 350ms', () => {
    const onSend = vi.fn()
    const onStop = vi.fn()
    const baseProps = {
      attachDisabled: false,
      dictationDisabled: false,
      sendDisabled: false,
      isDictating: false,
      isDictationHoldMode: false,
      onAttach: () => {},
      onDictationToggle: () => {},
      onDictationHoldStart: () => {},
      onDictationHoldEnd: () => {},
      onSend,
      onStop,
      sessionOptionsSurface: null,
      sessionOptionsSnapshot: []
    }

    // Active turn with empty draft shows Stop.
    act(() => {
      root.render(
        <TooltipProvider>
          <NativeChatComposerActions {...baseProps} isWorking={true} hasDraft={false} />
        </TooltipProvider>
      )
    })
    expect(container.querySelector('[data-native-chat-critical-action="stop"]')).not.toBeNull()

    // Turn completes and draft is present: button morphs to Send with coyote guard armed.
    act(() => {
      root.render(
        <TooltipProvider>
          <NativeChatComposerActions {...baseProps} isWorking={false} hasDraft={true} />
        </TooltipProvider>
      )
    })
    const sendButton = container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
    expect(sendButton).not.toBeNull()
    expect(sendButton.getAttribute('data-native-chat-coyote-guard')).toBe('true')

    // Click at 100ms is blocked.
    act(() => vi.advanceTimersByTime(100))
    act(() => {
      sendButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(onSend).not.toHaveBeenCalled()

    // Click after 350ms succeeds.
    act(() => vi.advanceTimersByTime(260))
    expect(sendButton.getAttribute('data-native-chat-coyote-guard')).toBeNull()
    act(() => {
      sendButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('does not arm the 350ms click guard when switching scopeKey from a working chat to an idle chat', () => {
    const onSend = vi.fn()
    const baseProps = {
      attachDisabled: false,
      dictationDisabled: false,
      sendDisabled: false,
      isDictating: false,
      isDictationHoldMode: false,
      onAttach: () => {},
      onDictationToggle: () => {},
      onDictationHoldStart: () => {},
      onDictationHoldEnd: () => {},
      onSend,
      onStop: () => {},
      sessionOptionsSurface: null,
      sessionOptionsSnapshot: []
    }

    act(() => {
      root.render(
        <TooltipProvider>
          <NativeChatComposerActions
            {...baseProps}
            scopeKey="chat:working"
            isWorking={true}
            hasDraft={false}
          />
        </TooltipProvider>
      )
    })

    // Switch to a different, idle chat immediately.
    act(() => {
      root.render(
        <TooltipProvider>
          <NativeChatComposerActions
            {...baseProps}
            scopeKey="chat:idle"
            isWorking={false}
            hasDraft={true}
          />
        </TooltipProvider>
      )
    })

    const sendButton = container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
    expect(sendButton.getAttribute('data-native-chat-coyote-guard')).toBeNull()
    act(() => {
      sendButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('suppresses coyote guard in NativeChatComposerActions and useNativeChatComposerSubmit when lastTransitionReason="reset"', () => {
    const onSend = vi.fn()
    const baseProps = {
      attachDisabled: false,
      dictationDisabled: false,
      sendDisabled: false,
      isDictating: false,
      isDictationHoldMode: false,
      onAttach: () => {},
      onDictationToggle: () => {},
      onDictationHoldStart: () => {},
      onDictationHoldEnd: () => {},
      onSend,
      onStop: () => {},
      sessionOptionsSurface: null,
      sessionOptionsSnapshot: []
    }

    act(() => {
      root.render(
        <TooltipProvider>
          <NativeChatComposerActions
            {...baseProps}
            scopeKey="chat:same"
            isWorking={true}
            lastTransitionReason="batch"
            hasDraft={false}
          />
        </TooltipProvider>
      )
    })
    // Same scope drops working due to explicit reset -> must NOT arm coyote guard!
    act(() => {
      root.render(
        <TooltipProvider>
          <NativeChatComposerActions
            {...baseProps}
            scopeKey="chat:same"
            isWorking={false}
            lastTransitionReason="reset"
            hasDraft={true}
          />
        </TooltipProvider>
      )
    })
    const sendButton = container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
    expect(sendButton.getAttribute('data-native-chat-coyote-guard')).toBeNull()
    act(() => {
      sendButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(onSend).toHaveBeenCalledTimes(1)

    // Verify useNativeChatComposerSubmit reads structuredTransport.lastTransitionReason end-to-end
    const sendStructured = vi.fn(async () => true)
    let latestSubmit!: ReturnType<typeof useNativeChatComposerSubmit>
    function SubmitHarness({
      isWorking,
      reason
    }: {
      isWorking: boolean
      reason: 'batch' | 'reset'
    }) {
      latestSubmit = useNativeChatComposerSubmit({
        structuredTransport: {
          lastTransitionReason: reason,
          optionSnapshot: [],
          optionsSurface: { setOption: async () => true },
          capturePresentation: () => () => true,
          dispatchCommand: async () => ({ kind: 'ignored' }),
          send: () => true,
          onError: () => {},
          runtime: 'local',
          sessionId: 'sess-reset',
          runtimeEnvironmentId: null
        } as unknown as NativeChatStructuredComposerTransport,
        draftScopeKey: 'scope:submit-reset',
        draft: 'follow up',
        caret: 9,
        textareaRef: { current: null },
        imageAttachments: [],
        disabled: false,
        isWorking,
        sendPty: () => {},
        sendStructured,
        setDraft: () => {},
        setCaret: () => {}
      })
      return null
    }

    act(() => root.render(<SubmitHarness isWorking={true} reason="batch" />))
    act(() => root.render(<SubmitHarness isWorking={false} reason="reset" />))
    act(() => latestSubmit.send({ source: 'keyboard' }))
    expect(sendStructured).toHaveBeenCalledTimes(1)

    // Contrast: real batch turn-end DOES arm keyboard coyote guard and blocks immediate Enter!
    act(() => root.render(<SubmitHarness isWorking={true} reason="batch" />))
    act(() => root.render(<SubmitHarness isWorking={false} reason="batch" />))
    act(() => latestSubmit.send({ source: 'keyboard' }))
    expect(sendStructured).toHaveBeenCalledTimes(1)
  })
})
