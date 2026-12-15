// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import { pickDefaultSourceControlAgent } from '@/components/right-sidebar/source-control/commit/component-gates'
import { sourceControlActionAgentPreview } from './SourceControlActionAgentPicker'
import { useSourceControlActionAgent } from './use-source-control-action-agent'

const initialStoreState = useAppStore.getState()

describe('source-control external agent opt-in policy', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('honors enabledExternalAgents in pickDefaultSourceControlAgent', () => {
    expect(pickDefaultSourceControlAgent(null, ['claude', 'codex'], [], [])).toBeNull()
    expect(pickDefaultSourceControlAgent(null, ['claude', 'codex'], [], ['codex'])).toBe('codex')
  })

  it('honors pelagoEnabledExternalAgents in useSourceControlActionAgent', () => {
    useAppStore.setState({
      localDetectedAgentIdsByContext: { host: ['claude', 'codex'] },
      settings: {
        ...initialStoreState.settings!,
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: []
      }
    })
    const { result, rerender } = renderHook(() => useSourceControlActionAgent(null, null))
    expect(result.current.status).toBe('ready')
    if (result.current.status === 'ready') {
      expect(result.current.agent).toBeNull()
    }

    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings!,
        pelagoEnabledExternalAgents: ['codex']
      }
    })
    rerender()
    expect(result.current.status).toBe('ready')
    if (result.current.status === 'ready') {
      expect(result.current.agent).toBe('codex')
    }
  })

  it('honors pelagoEnabledExternalAgents in sourceControlActionAgentPreview', () => {
    useAppStore.setState({
      settings: {
        ...initialStoreState.settings!,
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: []
      }
    })
    const observation = {
      preferencesPending: false,
      preferences: {
        defaultTuiAgent: null,
        disabledTuiAgents: [],
        agentLaunchChoices: {}
      },
      detection: {
        detectedIds: ['claude', 'codex']
      }
    } as never

    expect(sourceControlActionAgentPreview(observation, null)).toEqual({
      status: 'ready',
      agent: null
    })
    expect(sourceControlActionAgentPreview(observation, null, ['codex'])).toEqual({
      status: 'ready',
      agent: 'codex'
    })
  })
})
