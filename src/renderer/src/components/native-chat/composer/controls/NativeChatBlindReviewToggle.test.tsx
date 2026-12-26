// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { NativeChatBlindReviewToggle } from './NativeChatBlindReviewToggle'
import {
  resetBlindReviewUiOverrides,
  useNativeChatBlindReview
} from './use-native-chat-blind-review'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn(async () => ({ enabled: false }))
}))

function HookHarness({
  scopeKey,
  sessionId,
  setOption
}: {
  scopeKey: string
  sessionId?: string
  setOption: (id: string, value: string | boolean) => Promise<{ snapshot: never[] }>
}) {
  const { enabled, onToggle } = useNativeChatBlindReview({
    scopeKey,
    sessionId,
    sessionOptionsSurface: {
      getSnapshot: () => [],
      setOption,
      invokeAction: async () => ({ snapshot: [] }),
      subscribe: () => () => {}
    }
  })
  return <NativeChatBlindReviewToggle scopeKey={scopeKey} enabled={enabled} onToggle={onToggle} />
}

function renderWithTooltip(ui: React.ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

afterEach(() => {
  cleanup()
  resetBlindReviewUiOverrides()
  vi.clearAllMocks()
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

  it('persists per-session state across remounts and notifies agentSession.setBlindReview + sessionOptionsSurface.setOption', () => {
    const setOption = vi.fn(async () => ({ snapshot: [] }))
    const { unmount } = renderWithTooltip(
      <HookHarness scopeKey="scope-audit-9" sessionId="sess-audit-9" setOption={setOption} />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Blind-Review Mode' }))
    expect(screen.getByText('Blind Review ON')).toBeTruthy()
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      expect.anything(),
      'agentSession.setBlindReview',
      { sessionKey: 'sess-audit-9', enabled: true }
    )
    expect(setOption).toHaveBeenCalledWith('blindReviewMode', 'true')

    // Remounting preserves the toggled-on state for the same session!
    unmount()
    renderWithTooltip(
      <HookHarness scopeKey="scope-audit-9" sessionId="sess-audit-9" setOption={setOption} />
    )
    expect(screen.getByText('Blind Review ON')).toBeTruthy()
  })
})
