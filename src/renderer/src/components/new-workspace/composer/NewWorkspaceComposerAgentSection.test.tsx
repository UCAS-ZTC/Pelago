// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NewTabAgentMenuModel } from '@/components/agent/launch-menu/new-tab-agent-menu-model'

const pickerCapture = vi.hoisted(() => ({
  lastProps: null as null | {
    model: NewTabAgentMenuModel
    agent: string | null
  }
}))

vi.mock('@/components/agent/AgentLaunchPicker', () => ({
  AgentLaunchPicker: (props: { model: NewTabAgentMenuModel; agent: string | null }) => {
    pickerCapture.lastProps = props
    return <div data-testid="mock-agent-launch-picker" />
  }
}))

import { NewWorkspaceComposerAgentSection } from './NewWorkspaceComposerAgentSection'

describe('[P1-20] NewWorkspaceComposerAgentSection visibleQuickAgents filtering', () => {
  afterEach(() => {
    cleanup()
    pickerCapture.lastProps = null
  })

  it('filters settled model rows by visibleQuickAgents and hides disabled external CLIs', () => {
    const settledModel: NewTabAgentMenuModel = {
      state: 'settled',
      rows: [
        { kind: 'chat', agent: 'pelago-direct', executionHostId: 'local' } as never,
        { kind: 'cli', agent: 'claude', executionHostId: 'local' } as never,
        { kind: 'cli', agent: 'codex', executionHostId: 'local' } as never
      ],
      detection: {
        detectedIds: ['claude', 'codex'],
        isLoading: false,
        detectionFailed: false,
        isRefreshing: false,
        needsServerUpdate: false,
        refresh: vi.fn(async () => ['claude', 'codex']) as never
      }
    }

    render(
      <TooltipProvider>
        <NewWorkspaceComposerAgentSection
          quickAgent="claude"
          agentSurfaceRows={{
            model: settledModel,
            selection: { cli: false }
          } as never}
          agentPickerDraft={undefined}
          agentSetupDisabled={false}
          onQuickAgentChange={vi.fn()}
          agentRows={{ target: 'local', detectionTarget: { kind: 'local' } } as never}
          onOpenAgentSettings={vi.fn()}
          createDisabled={false}
          onCreate={vi.fn()}
          advancedOpen={false}
          onToggleAdvanced={vi.fn()}
          visibleQuickAgents={[{ id: 'pelago-direct', label: 'Pelago Direct' } as never]}
          defaultTuiAgent="claude"
          handleSetDefaultAgent={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(pickerCapture.lastProps?.model.state).toBe('settled')
    if (pickerCapture.lastProps?.model.state === 'settled') {
      expect(pickerCapture.lastProps.model.rows.map((row) => row.agent)).toEqual(['pelago-direct'])
    }
    // Stale disallowed quickAgent ('claude') is cleared rather than passed to AgentLaunchPicker.
    expect(pickerCapture.lastProps?.agent).toBeNull()
  })
})
