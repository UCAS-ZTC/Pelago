// @vitest-environment happy-dom
// Component & visibility tests for the Focus Mode Floating Frosted-Glass Chat Capsule.
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { resolveFocusCapsuleVisibility } from './focus-capsule-visibility'
import { FocusChatCapsule } from './FocusChatCapsule'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  openBotHomeTab: vi.fn(async () => true)
}))

describe('resolveFocusCapsuleVisibility', () => {
  it('hides in Settings and when Engineering right AI pane is already expanded', () => {
    expect(
      resolveFocusCapsuleVisibility({
        activeView: 'settings',
        isEngineeringMode: true,
        zenMode: false,
        rightAgentOpen: false,
        hasActiveWorktree: true,
        showDedicatedIdeEditor: true,
        hasVisibleBrowserPane: false
      }).visible
    ).toBe(false)

    expect(
      resolveFocusCapsuleVisibility({
        activeView: 'terminal',
        isEngineeringMode: true,
        zenMode: false,
        rightAgentOpen: true,
        hasActiveWorktree: true,
        showDedicatedIdeEditor: true,
        hasVisibleBrowserPane: false
      }).visible
    ).toBe(false)
  })

  it('shows in Engineering Mode collapsed-agent, Zen Focus, and Browser workspaces', () => {
    expect(
      resolveFocusCapsuleVisibility({
        activeView: 'terminal',
        isEngineeringMode: true,
        zenMode: false,
        rightAgentOpen: false,
        hasActiveWorktree: true,
        showDedicatedIdeEditor: true,
        hasVisibleBrowserPane: false
      })
    ).toEqual({ visible: true, reason: 'engineering-collapsed-agent' })

    expect(
      resolveFocusCapsuleVisibility({
        activeView: 'terminal',
        isEngineeringMode: false,
        zenMode: true,
        rightAgentOpen: false,
        hasActiveWorktree: false,
        showDedicatedIdeEditor: false,
        hasVisibleBrowserPane: false
      })
    ).toEqual({ visible: true, reason: 'zen-focus' })

    expect(
      resolveFocusCapsuleVisibility({
        activeView: 'terminal',
        isEngineeringMode: false,
        zenMode: false,
        rightAgentOpen: false,
        hasActiveWorktree: false,
        showDedicatedIdeEditor: false,
        hasVisibleBrowserPane: true
      })
    ).toEqual({ visible: true, reason: 'browser-workspace' })
  })
})

describe('FocusChatCapsule component', () => {
  it('renders working status pulse, expands for quick prompt, submits, and expands to full chat pane', () => {
    const onSubmitPrompt = vi.fn()
    const onExpandToFullChat = vi.fn()

    render(
      <FocusChatCapsule
        activeView="terminal"
        isEngineeringMode={true}
        zenMode={false}
        rightAgentOpen={false}
        hasActiveWorktree={true}
        showDedicatedIdeEditor={true}
        hasVisibleBrowserPane={false}
        activeWorktreeId="wt-1"
        isWorking={true}
        workingLabel="Refactoring auth..."
        onSubmitPrompt={onSubmitPrompt}
        onExpandToFullChat={onExpandToFullChat}
      />
    )

    expect(screen.getByTestId('focus-chat-capsule')).toBeTruthy()
    expect(screen.getByTestId('focus-capsule-working-pulse')).toBeTruthy()
    expect(screen.getByText('Refactoring auth...')).toBeTruthy()

    // Click pill to expand input bar.
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    expect(screen.getByTestId('focus-chat-capsule-expanded')).toBeTruthy()

    const input = screen.getByPlaceholderText('Ask AI about this workspace...')
    fireEvent.change(input, { target: { value: 'Explain this diff' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSubmitPrompt).toHaveBeenCalledWith('Explain this diff')

    // One-click expand to full AI chat pane.
    fireEvent.click(screen.getByRole('button', { name: 'Expand full AI chat pane' }))
    expect(onExpandToFullChat).toHaveBeenCalledTimes(1)
  })
})
