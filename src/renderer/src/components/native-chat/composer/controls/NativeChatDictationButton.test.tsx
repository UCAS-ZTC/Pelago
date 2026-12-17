// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { NativeChatDictationButton } from './NativeChatDictationButton'
import { showDictationNoModelToast, showDictationStartErrorToast } from '@/components/dictation/dictation-toasts'

const mocks = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    message: vi.fn()
  })
}))

vi.mock('sonner', () => ({
  toast: mocks.toast
}))

const initialStoreState = useAppStore.getState()

describe('NativeChatDictationButton & slim-build dictation toasts (P1-39c)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('wraps disabled mic button in a hoverable span with voice-settings tooltip & click guidance when voice is disabled', () => {
    useAppStore.setState({
      settings: { voice: { enabled: false } } as unknown as ReturnType<
        typeof useAppStore.getState
      >['settings']
    })
    render(
      <TooltipProvider>
        <NativeChatDictationButton
          disabled
          isDictating={false}
          isHoldMode={false}
          onToggle={vi.fn()}
          onHoldStart={vi.fn()}
          onHoldEnd={vi.fn()}
        />
      </TooltipProvider>
    )

    const wrapper = document.querySelector('[data-dictation-disabled-voice-off="true"]')
    expect(wrapper).not.toBeNull()
    const button = screen.getByRole('button', {
      name: /Enable voice dictation in Settings → Voice/i
    })
    expect((button as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(wrapper as Element)
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('Voice dictation is disabled'),
      expect.objectContaining({ action: expect.objectContaining({ label: 'Open Settings' }) })
    )
  })

  it('shows cloud transcription guidance instead of download-local-model text in slim builds', () => {
    showDictationNoModelToast({ hasLocalModels: false })
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('Configure a cloud transcription endpoint or API key'),
      expect.objectContaining({ id: 'dictation-no-model' })
    )
    expect(mocks.toast.mock.calls[0]?.[0]).not.toContain('Download one')

    mocks.toast.mockClear()
    showDictationNoModelToast({ hasLocalModels: true })
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('Download one in Settings > Voice'),
      expect.objectContaining({ id: 'dictation-no-model' })
    )

    mocks.toast.mockClear()
    showDictationStartErrorToast('voice_model_not_ready', { hasLocalModels: false })
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('Configure a cloud transcription endpoint or API key'),
      expect.any(Object)
    )
  })
})
