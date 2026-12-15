import { afterEach, describe, expect, it } from 'vitest'
import {
  configureAiVaultSessionSources,
  resetAiVaultSessionSourcesForTests
} from '../ai-vault/discovery/ai-vault-session-sources-registry'
import {
  installSessionSearchDataRoot,
  sessionSearchServiceInit
} from './session-search-service-init'

describe('sessionSearchServiceInit external agent visibility roots', () => {
  afterEach(() => {
    resetAiVaultSessionSourcesForTests()
  })

  it('populates initial pelagoEnabledExternalAgents and disabledTuiAgents from registered store settings', () => {
    installSessionSearchDataRoot('/tmp/pelago-search-init-test')
    configureAiVaultSessionSources({
      getAgentVisibilitySettings: () => ({
        pelagoEnabledExternalAgents: [],
        disabledTuiAgents: ['grok']
      })
    })

    const init = sessionSearchServiceInit()
    expect(init).not.toBeNull()
    expect(init?.roots.pelagoEnabledExternalAgents).toEqual([])
    expect(init?.roots.disabledTuiAgents).toEqual(['grok'])

    // Live updates to visibility settings are reflected on subsequent init reads
    configureAiVaultSessionSources({
      getAgentVisibilitySettings: () => ({
        pelagoEnabledExternalAgents: ['codex', 'claude'],
        disabledTuiAgents: []
      })
    })
    const updated = sessionSearchServiceInit()
    expect(updated?.roots.pelagoEnabledExternalAgents).toEqual(['codex', 'claude'])
    expect(updated?.roots.disabledTuiAgents).toEqual([])
  })
})
