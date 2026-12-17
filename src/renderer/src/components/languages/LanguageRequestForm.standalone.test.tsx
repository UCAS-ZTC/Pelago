// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LanguageRequestForm } from './LanguageRequestForm'
import { LanguagePickerView, type LanguagePickerViewProps } from './LanguagePickerView'

const mocks = vi.hoisted(() => ({
  openHelpLink: vi.fn(),
  writeClipboardText: vi.fn(),
  submitFeedback: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('../sidebar/chrome/help-link-open', () => ({
  openHelpLink: (...args: unknown[]) => mocks.openHelpLink(...args)
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))

const initialStoreState = useAppStore.getState()

function setSettingsPatch(patch: Record<string, unknown>): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? ({ ...state.settings, ...patch } as typeof state.settings)
      : (patch as unknown as typeof state.settings)
  }))
}

function pickerProps(overrides: Partial<LanguagePickerViewProps> = {}): LanguagePickerViewProps {
  return {
    onboarding: false,
    query: '',
    onQueryChange: vi.fn(),
    pinned: null,
    builtIns: [
      {
        id: 'en',
        name: 'English',
        selected: true,
        failed: false,
        busy: false,
        disabled: false,
        onSelect: vi.fn()
      }
    ],
    community: [],
    catalogStatus: 'ready',
    catalogSupported: true,
    refreshing: false,
    busy: false,
    footerBusy: false,
    onRefresh: vi.fn(),
    pluginsDisabled: false,
    failedLanguage: null,
    onRetryLanguage: vi.fn(),
    error: null,
    switchBackTo: null,
    onSwitchBack: vi.fn(),
    requesting: false,
    onRequest: vi.fn(),
    onRequestBack: vi.fn(),
    onManagePlugins: vi.fn(),
    onDone: vi.fn(),
    ...overrides
  }
}

describe('LanguageRequestForm & LanguagePickerView standalone gates (P1-39a)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    mocks.writeClipboardText.mockResolvedValue(undefined)
    mocks.submitFeedback.mockResolvedValue({ ok: false, error: 'Upstream disabled' })
    window.api = {
      ...window.api,
      ui: { writeClipboardText: mocks.writeClipboardText },
      feedback: { submit: mocks.submitFeedback }
    } as unknown as typeof window.api
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('opens UCAS-ZTC/Pelago GitHub Issues and copies request in standalone mode without calling feedback.submit', async () => {
    setSettingsPatch({ pelagoCloudCompatEnabled: false })
    render(<LanguageRequestForm onBack={vi.fn()} onDone={vi.fn()} onboarding={false} />)

    fireEvent.change(screen.getByLabelText(/Which language/i), { target: { value: 'Polski' } })
    fireEvent.click(screen.getByRole('button', { name: /Open GitHub Issue/i }))

    await waitFor(() => {
      expect(mocks.openHelpLink).toHaveBeenCalledWith(
        expect.stringContaining('https://github.com/UCAS-ZTC/Pelago/issues/new?'),
        { destination: 'system' }
      )
    })
    expect(mocks.writeClipboardText).toHaveBeenCalledWith(expect.stringContaining('Polski'))
    expect(mocks.submitFeedback).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('GitHub Issues')
  })

  it('surfaces real result.error when feedback.submit fails in Cloud Compatibility mode', async () => {
    setSettingsPatch({ pelagoCloudCompatEnabled: true })
    mocks.submitFeedback.mockResolvedValueOnce({ ok: false, error: 'Rate limit exceeded' })
    render(<LanguageRequestForm onBack={vi.fn()} onDone={vi.fn()} onboarding={false} />)

    fireEvent.change(screen.getByLabelText(/Which language/i), { target: { value: 'Tiếng Việt' } })
    fireEvent.click(screen.getByRole('button', { name: /Request language/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Rate limit exceeded')
    })
    expect(mocks.submitFeedback).toHaveBeenCalledTimes(1)
  })

  it('hides Turn on in Plugins and Browse in Plugins unless pelagoCloudCompatEnabled && pluginSystemEnabled', () => {
    const wrap = (props: LanguagePickerViewProps) => (
      <TooltipProvider>
        <Dialog open>
          <DialogContent>
            <LanguagePickerView {...props} />
          </DialogContent>
        </Dialog>
      </TooltipProvider>
    )
    setSettingsPatch({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: false })
    const { rerender } = render(wrap(pickerProps({ pluginsDisabled: true })))
    expect(screen.queryByRole('button', { name: /Turn on in Plugins/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Browse in Plugins/i })).toBeNull()

    setSettingsPatch({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: false })
    rerender(wrap(pickerProps({ pluginsDisabled: true })))
    expect(screen.queryByRole('button', { name: /Turn on in Plugins/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Browse in Plugins/i })).toBeNull()

    setSettingsPatch({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: true })
    rerender(wrap(pickerProps({ pluginsDisabled: false })))
    expect(screen.getByRole('button', { name: /Browse in Plugins/i })).toBeTruthy()
  })
})
