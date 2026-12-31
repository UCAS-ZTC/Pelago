// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import { useAppStore } from '@/store/index'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import { NativeChatHarnessSwitcherPopover } from './NativeChatHarnessSwitcherPopover'

vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({
    providers: [
      {
        id: 'prov-1',
        label: 'OpenAI',
        protocol: 'openai-responses',
        enabled: true,
        authHeaderMode: 'bearer',
        keys: [{ id: 'key-1', enabled: true, hasSecret: true }],
        models: [{ id: 'gpt-5', displayName: 'GPT-5', enabled: true }]
      }
    ],
    routeGroups: [],
    loading: false
  })
}))

const initialStoreState = useAppStore.getState()

const modelOption: SessionOptionDescriptor = {
  id: 'model',
  category: 'model',
  label: 'Model',
  transport: 'agent-session',
  settable: true,
  valueSource: 'reported',
  kind: {
    type: 'select',
    currentValue: 'prov-1/gpt-5',
    choices: [{ value: 'prov-1/gpt-5', label: 'GPT-5' }]
  }
}

const effortOption: SessionOptionDescriptor = {
  id: 'effort',
  category: 'thought_level',
  label: 'Reasoning effort',
  transport: 'agent-session',
  settable: true,
  valueSource: 'reported',
  kind: {
    type: 'select',
    currentValue: 'medium',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' }
    ]
  }
}

function makeHarnessSwitch(
  overrides: Partial<NativeChatHarnessSwitchControl> = {}
): NativeChatHarnessSwitchControl {
  return {
    activeAgent: 'pelago-direct',
    pendingSwitch: null,
    selectedAgent: 'pelago-direct',
    switching: false,
    target: { kind: 'local' },
    entries: [],
    supportsModelFabric: true,
    effectiveModelFabric: { providerId: 'prov-1', modelId: 'gpt-5' },
    switchTo: vi.fn().mockResolvedValue(true),
    ...overrides
  }
}

describe('NativeChatHarnessSwitcherPopover', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('does not render an empty tablist when there are no chat entries on a non-Model-Fabric target', () => {
    render(
      <TooltipProvider>
        <NativeChatHarnessSwitcherPopover
          harnessSwitch={makeHarnessSwitch({
            activeAgent: 'custom-non-tui',
            selectedAgent: 'custom-non-tui',
            target: { kind: 'environment', environmentId: 'env-1' },
            supportsModelFabric: false,
            entries: []
          })}
          model={modelOption}
          modelReason={null}
          options={[]}
          pendingIds={new Set()}
          onSetOption={vi.fn()}
          onAction={vi.fn()}
          onClose={vi.fn()}
          onNotePick={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('renders inline reasoning effort options for live Pelago Direct chats and lets the user change effort', () => {
    const onSetOption = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatHarnessSwitcherPopover
          harnessSwitch={makeHarnessSwitch()}
          model={modelOption}
          modelReason={null}
          options={[effortOption]}
          pendingIds={new Set()}
          onSetOption={onSetOption}
          onAction={vi.fn()}
          onClose={vi.fn()}
          onNotePick={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-option-id="effort"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: /High/i }))
    expect(onSetOption).toHaveBeenCalledWith(effortOption, 'high')
  })

  it('supports Tab/ArrowDown from agent tabs to Pelago Direct search input and Shift+Tab back to the active tab', () => {
    const codexEntry: AgentPickerEntry = {
      agent: 'codex',
      label: 'Codex',
      rows: [],
      surfaces: ['chat'],
      defaultSurface: 'chat',
      terminal: {},
      structured: {},
      catalog: { origin: 'unknown' },
      catalogRead: 'settled'
    }

    render(
      <TooltipProvider>
        <NativeChatHarnessSwitcherPopover
          harnessSwitch={makeHarnessSwitch({ entries: [codexEntry] })}
          model={modelOption}
          modelReason={null}
          options={[effortOption]}
          pendingIds={new Set()}
          onSetOption={vi.fn()}
          onAction={vi.fn()}
          onClose={vi.fn()}
          onNotePick={vi.fn()}
        />
      </TooltipProvider>
    )

    const searchInput = document.querySelector<HTMLInputElement>('[cmdk-input]')
    expect(searchInput).not.toBeNull()

    const activeTab = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    expect(activeTab).not.toBeNull()

    activeTab!.focus()
    fireEvent.keyDown(activeTab!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(searchInput)

    fireEvent.keyDown(searchInput!, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(activeTab)
  })
})
