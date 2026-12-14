// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { AutomationBotTargetFields } from './AutomationBotTargetFields'

// Render Radix Select items inline in happy-dom so option presence/absence is directly assertable.
vi.mock('@/components/ui/select', () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
  SelectValue: () => <span />,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <div data-select-item={value}>{children}</div>
  )
}))

const initialState = useAppStore.getState()

function setCloudCompat(enabled: boolean): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: enabled }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: enabled } as unknown as typeof state.settings)
  }))
}

describe('AutomationBotTargetFields cloud target gating', () => {
  beforeEach(() => {
    useAppStore.setState(initialState, true)
    setCloudCompat(false)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialState, true)
  })

  it('hides event thread, Slack channel, and Linear issue targets in standalone Pelago mode and never mentions Orca Cloud', () => {
    render(
      <AutomationBotTargetFields
        target={{ botId: 'b1', runsIn: 'new', resultsTo: 'chat' }}
        bot={{ name: 'Analyst', slack: null, linear: null }}
        hasEventThread={false}
        threadReplies={false}
        onChange={vi.fn()}
      />
    )

    expect(document.querySelector('[data-select-item="chat"]')).not.toBeNull()
    expect(document.querySelector('[data-select-item="none"]')).not.toBeNull()
    expect(document.querySelector('[data-select-item="thread"]')).toBeNull()
    expect(document.querySelector('[data-select-item="channel"]')).toBeNull()
    expect(document.querySelector('[data-select-item="linear"]')).toBeNull()
    expect(screen.queryByText(/Orca Cloud/i)).toBeNull()
  })

  it('exposes thread, channel, and linear options when pelagoCloudCompatEnabled is true without Orca Cloud copy', () => {
    setCloudCompat(true)
    render(
      <AutomationBotTargetFields
        target={{ botId: 'b1', runsIn: 'new', resultsTo: 'chat' }}
        bot={{ name: 'Analyst', slack: null, linear: null }}
        hasEventThread={false}
        threadReplies={false}
        onChange={vi.fn()}
      />
    )

    expect(document.querySelector('[data-select-item="thread"]')).not.toBeNull()
    expect(document.querySelector('[data-select-item="channel"]')).not.toBeNull()
    expect(document.querySelector('[data-select-item="linear"]')).not.toBeNull()
    expect(screen.queryByText(/Orca Cloud/i)).toBeNull()
  })
})
