// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { FloatingTerminalToggleButton } from './FloatingTerminalToggleButton'

const initialState = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialState, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialState, true)
})

describe('[R1-36] floating workspace default trigger location & modal/settings suppression', () => {
  it('defaults floatingTerminalTriggerLocation to status-bar instead of corner floating-button', () => {
    const defaults = getDefaultSettings('/Users/test')
    expect(defaults.floatingTerminalTriggerLocation).toBe('status-bar')
  })

  it('suppresses FloatingTerminalToggleButton when Settings or any modal is open', () => {
    useAppStore.setState({ activeView: 'ztc-dashboard', activeModal: 'none' })
    const { container, rerender } = render(
      <TooltipProvider>
        <FloatingTerminalToggleButton open={false} onToggle={vi.fn()} />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-floating-terminal-toggle]')).not.toBeNull()

    useAppStore.setState({ activeView: 'settings', activeModal: 'none' })
    rerender(
      <TooltipProvider>
        <FloatingTerminalToggleButton open={false} onToggle={vi.fn()} />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-floating-terminal-toggle]')).toBeNull()

    useAppStore.setState({ activeView: 'ztc-dashboard', activeModal: 'bot-templates' })
    rerender(
      <TooltipProvider>
        <FloatingTerminalToggleButton open={false} onToggle={vi.fn()} />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-floating-terminal-toggle]')).toBeNull()
  })
})
