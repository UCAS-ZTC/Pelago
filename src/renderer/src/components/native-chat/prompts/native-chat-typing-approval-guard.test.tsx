// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeChatApprovalCard } from './NativeChatApprovalCard'
import { NativeChatApprovalTypingGuardBanner } from './NativeChatApprovalTypingGuardBanner'
import {
  clearComposerKeystroke,
  COMPOSER_TYPING_APPROVAL_GUARD_MS,
  findApprovalDeclineOptionId,
  isComposerActivelyTyping,
  recordComposerKeystroke,
  resetComposerTypingGuardRegistry,
  useApprovalTypingGuard,
  type ApprovalTypingGuardState
} from './native-chat-typing-approval-guard'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'))
  resetComposerTypingGuardRegistry()
  container = document.createElement('div')
  container.setAttribute('data-native-chat-root', 'true')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  resetComposerTypingGuardRegistry()
  vi.useRealTimers()
})

const approval = {
  title: 'Run shell command?',
  description: 'rm -rf dist',
  options: [
    { label: 'Allow', send: 'allow_once' },
    { label: 'Deny', send: 'deny' }
  ]
}

describe('1.5s active-typing approval focus guard + safe redirect', () => {
  it('tracks active typing for 1500ms and locates safe decline option IDs', () => {
    const start = Date.now()
    recordComposerKeystroke('scope-a', start)
    expect(isComposerActivelyTyping('scope-a', start + 1499)).toBe(true)
    expect(isComposerActivelyTyping('scope-a', start + COMPOSER_TYPING_APPROVAL_GUARD_MS)).toBe(
      false
    )

    expect(findApprovalDeclineOptionId(approval.options)).toBe('deny')
    expect(
      findApprovalDeclineOptionId([
        { label: 'Approve', send: 'opt1' },
        { label: '拒绝本次操作', send: 'opt2' }
      ])
    ).toBe('opt2')

    clearComposerKeystroke('scope-a')
    expect(isComposerActivelyTyping('scope-a', start)).toBe(false)
  })

  it('does not steal keyboard focus from an actively typed composer when an approval card mounts', () => {
    function Pane({ showApproval }: { showApproval: boolean }) {
      return (
        <div>
          {showApproval ? (
            <NativeChatApprovalCard approval={approval} onChoose={() => {}} shouldFocus />
          ) : null}
          <div data-native-chat-composer-scope="scope-live">
            <textarea data-testid="composer" autoFocus />
          </div>
        </div>
      )
    }

    act(() => root.render(<Pane showApproval={false} />))
    const textarea = container.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!
    textarea.focus()
    expect(document.activeElement).toBe(textarea)

    // User typed 200ms ago, then approval pops up.
    recordComposerKeystroke('scope-live')
    act(() => vi.advanceTimersByTime(200))
    act(() => root.render(<Pane showApproval={true} />))

    // Focus MUST stay inside the composer, not jump onto Allow/Deny.
    expect(document.activeElement).toBe(textarea)
  })

  it('keeps composer open with typing cue for 1.5s, extends on new keystrokes, then enters redirect mode if draft remains', () => {
    let state!: ApprovalTypingGuardState
    let draftNonEmpty = true
    const onFocusApproval = vi.fn()

    function Harness({ promptKey }: { promptKey: string | null }) {
      state = useApprovalTypingGuard({
        scopeKey: 'scope-b',
        approvalPromptKey: promptKey,
        hasDraft: () => draftNonEmpty
      })
      return state.typingGuarded || state.redirectMode ? (
        <NativeChatApprovalTypingGuardBanner
          cue={state.typingGuarded ? 'typing' : 'redirect'}
          onFocusApproval={() => {
            state.releaseGuard()
            onFocusApproval()
          }}
        />
      ) : null
    }

    // Active typing immediately before approval arrives.
    recordComposerKeystroke('scope-b')
    act(() => root.render(<Harness promptKey="approval:1" />))
    expect(state.typingGuarded).toBe(true)
    expect(state.keepComposerOpen).toBe(true)
    expect(
      container.querySelector('[data-native-chat-approval-typing-guard="typing"]')
    ).not.toBeNull()

    // Another keystroke at 1000ms extends the 1.5s typing guard.
    act(() => vi.advanceTimersByTime(1000))
    act(() => recordComposerKeystroke('scope-b'))
    act(() => vi.advanceTimersByTime(1000))
    expect(state.typingGuarded).toBe(true)

    // Pausing 1.5s with a draft transitions to redirect mode (composer remains usable).
    act(() => vi.advanceTimersByTime(600))
    expect(state.typingGuarded).toBe(false)
    expect(state.redirectMode).toBe(true)
    expect(state.keepComposerOpen).toBe(true)
    expect(
      container.querySelector('[data-native-chat-approval-typing-guard="redirect"]')
    ).not.toBeNull()

    // Clicking "Review approval" releases the guard immediately.
    const reviewBtn = container.querySelector<HTMLButtonElement>('button')!
    act(() => reviewBtn.click())
    expect(onFocusApproval).toHaveBeenCalledTimes(1)
    expect(state.keepComposerOpen).toBe(false)

    // Pausing 1.5s with an EMPTY draft returns to idle cleanly.
    draftNonEmpty = false
    recordComposerKeystroke('scope-b')
    act(() => root.render(<Harness promptKey="approval:2" />))
    expect(state.typingGuarded).toBe(true)
    act(() => vi.advanceTimersByTime(1500))
    expect(state.typingGuarded).toBe(false)
    expect(state.redirectMode).toBe(false)
    expect(state.keepComposerOpen).toBe(false)
  })
})
