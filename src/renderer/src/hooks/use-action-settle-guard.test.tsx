// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ACTION_SETTLE_GUARD_MS, useActionSettleGuard } from './use-action-settle-guard'

const agreed = vi.fn()

function Sheet(): React.JSX.Element {
  const guard = useActionSettleGuard({ resetKey: 'P-1' })
  return (
    <div ref={guard.containerRef}>
      <button aria-disabled={guard.guarded || undefined} onClick={guard.guardClick(agreed)}>
        Agree
      </button>
    </div>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  agreed.mockClear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('takes a click in the first moment for an accident, and none later', () => {
  render(<Sheet />)
  const button = screen.getByRole('button')
  act(() => button.click())
  expect(agreed).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(ACTION_SETTLE_GUARD_MS))
  expect(button.getAttribute('aria-disabled')).toBeNull()
  act(() => button.click())
  expect(agreed).toHaveBeenCalledTimes(1)
})

it('frees the button although the timer fires before the clock has reached the moment', () => {
  const start = Date.now()
  render(<Sheet />)
  vi.spyOn(Date, 'now').mockReturnValue(start + ACTION_SETTLE_GUARD_MS - 1)
  act(() => vi.advanceTimersByTime(ACTION_SETTLE_GUARD_MS))
  const button = screen.getByRole('button')
  expect(button.getAttribute('aria-disabled')).toBeNull()
  act(() => button.click())
  expect(agreed).toHaveBeenCalledTimes(1)
})
