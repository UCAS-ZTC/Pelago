// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { SidebarFeedbackDialog } from './SidebarFeedbackDialog'

const mocks = vi.hoisted(() => ({
  openHelpLink: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('../chrome/help-link-open', () => ({
  openHelpLink: (...args: unknown[]) => mocks.openHelpLink(...args)
}))
vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))
vi.mock('./use-sidebar-feedback-environment-prefill', () => ({
  useSidebarFeedbackEnvironmentPrefill: () => {}
}))

const initialStoreState = useAppStore.getState()

describe('SidebarFeedbackDialog draft preservation during async copy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('keeps newer feedback typed while copying to clipboard is still in progress', async () => {
    let resolveCopy!: () => void
    const writeClipboardText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve
        })
    )
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { ui: { writeClipboardText } }
    })

    const onOpenChange = vi.fn()
    useAppStore.setState({
      feedbackDraft: {
        feedback: 'Initial bug report\n\n---\nPelago: 0.2.22\nOS: win32',
        submitAnonymously: false
      }
    })

    render(<SidebarFeedbackDialog open onOpenChange={onOpenChange} />)

    fireEvent.click(screen.getByRole('button', { name: /Open GitHub Issue/i }))
    expect(writeClipboardText).toHaveBeenCalledTimes(1)

    const textarea = screen.getByPlaceholderText('What could we improve?') as HTMLTextAreaElement
    fireEvent.change(textarea, {
      target: {
        value: 'Initial bug report + extra details typed during copy\n\n---\nPelago: 0.2.22\nOS: win32'
      }
    })

    await act(async () => {
      resolveCopy()
      await Promise.resolve()
    })

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(useAppStore.getState().feedbackDraft.feedback).toContain(
      'extra details typed during copy'
    )
  })

  it('clears the feedback draft when nothing changed while copying', async () => {
    const writeClipboardText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { ui: { writeClipboardText } }
    })

    const onOpenChange = vi.fn()
    useAppStore.setState({
      feedbackDraft: {
        feedback: 'Simple feedback\n\n---\nPelago: 0.2.22\nOS: win32',
        submitAnonymously: false
      }
    })

    render(<SidebarFeedbackDialog open onOpenChange={onOpenChange} />)
    fireEvent.click(screen.getByRole('button', { name: /Open GitHub Issue/i }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(useAppStore.getState().feedbackDraft.feedback).toBe('')
  })
})
