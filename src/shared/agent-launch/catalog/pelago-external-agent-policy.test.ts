import { describe, expect, it } from 'vitest'
import {
  buildDisableAllExternalAgentsUpdate,
  buildPelagoExternalAgentToggleUpdate,
  filterVisiblePelagoAgents,
  isExternalAgentVisibleInPelago,
  isExternalIdeAgent,
  normalizePelagoDefaultModelFabric,
  normalizePelagoEnabledExternalAgents
} from './pelago-external-agent-policy'
import { buildNewTabAgentMenuRows } from '../picker/agent-launch-picker-rows'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../model-fabric/model-fabric-schemas'
import type { TuiAgent } from './tui-agent'

const TEN_EXTERNAL_IDES: readonly TuiAgent[] = [
  'antigravity',
  'cursor',
  'codex',
  'claude',
  'opencode',
  'trae',
  'zcode',
  'hermes',
  'cline',
  'kilo'
]

describe('pelago-external-agent-policy', () => {
  it('distinguishes built-in Pelago Direct from third-party external IDE/CLI harnesses', () => {
    expect(isExternalIdeAgent('pelago-direct')).toBe(false)
    for (const agent of TEN_EXTERNAL_IDES) {
      expect(isExternalIdeAgent(agent)).toBe(true)
    }
  })

  it('hides all external IDEs by default when pelagoEnabledExternalAgents is empty while keeping pelago-direct visible', () => {
    const cleanDefaultSettings = {
      disabledTuiAgents: [] as TuiAgent[],
      pelagoEnabledExternalAgents: [] as TuiAgent[]
    }
    expect(isExternalAgentVisibleInPelago('pelago-direct', cleanDefaultSettings)).toBe(true)
    for (const agent of TEN_EXTERNAL_IDES) {
      expect(isExternalAgentVisibleInPelago(agent, cleanDefaultSettings)).toBe(false)
    }
    expect(
      filterVisiblePelagoAgents(['pelago-direct', ...TEN_EXTERNAL_IDES], cleanDefaultSettings)
    ).toEqual(['pelago-direct'])
  })

  it('shows only explicitly enabled external IDEs and cleanly clears defaultTuiAgent on toggle off', () => {
    const enabledPatch = buildPelagoExternalAgentToggleUpdate(
      {
        defaultTuiAgent: null,
        disabledTuiAgents: ['cursor'],
        pelagoEnabledExternalAgents: []
      },
      'cursor',
      true
    )
    expect(enabledPatch).toEqual({
      pelagoEnabledExternalAgents: ['cursor'],
      disabledTuiAgents: []
    })

    expect(
      filterVisiblePelagoAgents(['pelago-direct', ...TEN_EXTERNAL_IDES], {
        disabledTuiAgents: enabledPatch.disabledTuiAgents,
        pelagoEnabledExternalAgents: enabledPatch.pelagoEnabledExternalAgents
      })
    ).toEqual(['pelago-direct', 'cursor'])

    const disabledPatch = buildPelagoExternalAgentToggleUpdate(
      {
        defaultTuiAgent: 'cursor',
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: ['cursor', 'claude']
      },
      'cursor',
      false
    )
    expect(disabledPatch).toEqual({
      pelagoEnabledExternalAgents: ['claude'],
      defaultTuiAgent: null
    })
  })

  it('disables all external IDEs at once without clearing pelago-direct or blank default', () => {
    expect(buildDisableAllExternalAgentsUpdate({ defaultTuiAgent: 'cursor' })).toEqual({
      pelagoEnabledExternalAgents: [],
      defaultTuiAgent: null
    })
    expect(buildDisableAllExternalAgentsUpdate({ defaultTuiAgent: 'pelago-direct' })).toEqual({
      pelagoEnabledExternalAgents: []
    })
    expect(buildDisableAllExternalAgentsUpdate({ defaultTuiAgent: 'blank' })).toEqual({
      pelagoEnabledExternalAgents: []
    })
  })

  it('normalizes enabled external agent lists and validates global default Model Fabric refs safely', () => {
    expect(
      normalizePelagoEnabledExternalAgents([
        'cursor',
        'pelago-direct',
        'cursor',
        '__proto__',
        'not-an-agent',
        'claude'
      ])
    ).toEqual(['cursor', 'claude'])

    expect(
      normalizePelagoDefaultModelFabric({ providerId: 'deepseek', modelId: 'deepseek-chat' })
    ).toEqual({ providerId: 'deepseek', modelId: 'deepseek-chat' })
    expect(
      normalizePelagoDefaultModelFabric({
        providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
        modelId: 'coding'
      })
    ).toEqual({
      providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
      modelId: 'coding'
    })
    expect(normalizePelagoDefaultModelFabric({ providerId: '../bad', modelId: 'x' })).toBeNull()
    expect(normalizePelagoDefaultModelFabric({ providerId: 'openai', modelId: '' })).toBeNull()
    expect(
      normalizePelagoDefaultModelFabric({
        providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
        modelId: PELAGO_ROUTE_GROUP_PROVIDER_ID
      })
    ).toBeNull()
    expect(
      normalizePelagoDefaultModelFabric({
        providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
        modelId: 'has spaces'
      })
    ).toBeNull()
    expect(
      normalizePelagoDefaultModelFabric(Object.create({ providerId: 'openai', modelId: 'gpt-4o' }))
    ).toBeNull()
    expect(normalizePelagoDefaultModelFabric(['openai', 'gpt-4o'])).toBeNull()
    expect(normalizePelagoDefaultModelFabric(null)).toBeNull()
  })

  it('filters all 10 unenabled external IDEs out of buildNewTabAgentMenuRows while surfacing pelago-direct first', () => {
    const cleanRows = buildNewTabAgentMenuRows({
      settings: { disabledTuiAgents: [], pelagoEnabledExternalAgents: [] },
      detectedOnHost: [...TEN_EXTERNAL_IDES],
      chatAgents: ['pelago-direct', ...TEN_EXTERNAL_IDES],
      hostChatAnswer: () => 'yes',
      chatProgram: (agent) => (agent === 'pelago-direct' ? 'missing' : 'available'),
      offerAgentSetup: true
    })
    expect(cleanRows).toEqual([{ kind: 'chat', agent: 'pelago-direct', setup: true }])

    const optedInRows = buildNewTabAgentMenuRows({
      settings: { disabledTuiAgents: [], pelagoEnabledExternalAgents: ['cursor'] },
      detectedOnHost: [...TEN_EXTERNAL_IDES],
      chatAgents: ['pelago-direct', ...TEN_EXTERNAL_IDES],
      hostChatAnswer: () => 'yes',
      chatProgram: () => 'available',
      offerAgentSetup: true
    })
    expect(optedInRows.map((row) => row.agent)).toEqual(['pelago-direct', 'cursor'])
  })
})
