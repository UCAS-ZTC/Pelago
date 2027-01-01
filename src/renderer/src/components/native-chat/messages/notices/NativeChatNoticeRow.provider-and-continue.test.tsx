// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  NativeChatOrcaStopContext,
  type NativeChatOrcaStopView
} from './native-chat-orca-stop-context'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'

const continueNowSpy = vi.fn()
const UNNAMED_ERROR_STOP_VIEW: NativeChatOrcaStopView = {
  hostLabel: null,
  remoteHost: false,
  continueAvailable: true,
  offeredTurnItemId: 'turn-7',
  continueNow: continueNowSpy,
  retryableErrorItemId: null,
  retryFailedTurn: undefined,
  usageLimitTurnItemId: null,
  continueUsageLimit: () => {}
}

afterEach(() => {
  cleanup()
  continueNowSpy.mockClear()
})

describe('NativeChatNoticeRow truncated providerFrame size and legacy orcaStop Continue button', () => {
  it('shows original payload.byteLength in expanded details when tone="error" carries a truncated providerFrame', () => {
    render(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          tone: 'error',
          text: 'Request failed with upstream error',
          providerFrame: {
            provider: 'anthropic',
            kind: 'error',
            payload: {
              head: '{"error":"overloaded"}',
              digest: 'sha256:truncated-frame',
              truncated: true,
              byteLength: 4096
            }
          }
        }}
      />
    )

    const toggle = screen.queryByRole('button', { name: /Show details|Details/i })
    if (toggle) {
      fireEvent.click(toggle)
    }
    expect(document.body.textContent).toContain('4096')
  })

  it('renders NativeChatInterruptedContinueButton with Continue label and sr-only guidance for unnamed tone="error" orcaStop rows', () => {
    render(
      <TooltipProvider>
        <NativeChatOrcaStopContext.Provider value={UNNAMED_ERROR_STOP_VIEW}>
          <NativeChatNoticeRow
            messageId="err-stop-1"
            block={{
              type: 'text',
              tone: 'error',
              text: 'HTTP 502 Bad Gateway\n<!DOCTYPE html><html></html>',
              orcaStop: {
                cause: 'crash',
                turnItemId: 'turn-7'
              }
            }}
          />
        </NativeChatOrcaStopContext.Provider>
      </TooltipProvider>
    )

    const continueBtn = screen.getByRole('button', { name: /^Continue$/i })
    expect(continueBtn).toBeTruthy()
    expect(continueBtn.getAttribute('aria-describedby')).toBeTruthy()
    expect(document.body.textContent).toMatch(/checks whether its last step finished/i)
    fireEvent.click(continueBtn)
    expect(continueNowSpy).toHaveBeenCalledTimes(1)
  })
})
