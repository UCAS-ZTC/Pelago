// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatBlindReviewToggle } from './NativeChatBlindReviewToggle'

function renderWithTooltip(ui: React.ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

afterEach(() => {
  cleanup()
})

describe('NativeChatBlindReviewToggle', () => {
  it('toggles session Blind-Review Mode and displays the clear active badge indicator', () => {
    renderWithTooltip(<NativeChatBlindReviewToggle scopeKey="chat-audit-1" />)

    const toggle = screen.getByRole('button', { name: 'Toggle Blind-Review Mode' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByText('Blind Review ON')).toBeNull()

    fireEvent.click(toggle)

    const activeToggle = screen.getByRole('button', { name: 'Toggle Blind-Review Mode' })
    expect(activeToggle.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Blind Review ON')).toBeTruthy()
    expect(activeToggle.querySelector('[data-blind-review-badge="active"]')).toBeTruthy()
  })

  it('keeps per-session blind-review toggles isolated by scopeKey', () => {
    const { rerender } = renderWithTooltip(<NativeChatBlindReviewToggle scopeKey="session-a" />)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Blind-Review Mode' }))
    expect(screen.getByText('Blind Review ON')).toBeTruthy()

    rerender(
      <TooltipProvider>
        <NativeChatBlindReviewToggle scopeKey="session-b" />
      </TooltipProvider>
    )
    expect(screen.queryByText('Blind Review ON')).toBeNull()
  })

  it('supports controlled enabled/onToggle props', () => {
    const onToggle = vi.fn()
    renderWithTooltip(
      <NativeChatBlindReviewToggle enabled={true} onToggle={onToggle} />
    )
    expect(screen.getByText('Blind Review ON')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Blind-Review Mode' }))
    expect(onToggle).toHaveBeenCalledWith(false)
  })
})
