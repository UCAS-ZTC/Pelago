import { describe, expect, it } from 'vitest'
import {
  buildDisableAllExternalAgentsUpdate,
  buildPelagoExternalAgentToggleUpdate,
  EXTERNAL_STATUS_BAR_USAGE_PROVIDERS,
  filterBotAgentsByPelagoPolicy,
  filterVisiblePelagoAgents,
  hasAnyEnabledExternalAgents,
  isAccountProviderAllowedByPelagoPolicy,
  isBotAgentAllowedByPelagoPolicy,
  isExternalAgentVisibleInPelago,
  isExternalIdeAgent,
  isStatsUsageTabAllowedByPelagoPolicy,
  isStatusBarProviderAllowedByPelagoPolicy,
  normalizePelagoDefaultModelFabric,
  normalizePelagoEnabledExternalAgents
} from './pelago-external-agent-policy'
import { buildNewTabAgentMenuRows } from '../picker/agent-launch-picker-rows'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../model-fabric/model-fabric-schemas'
import { BOT_AGENTS } from '../../bots/bot-agent-ids'
import { DEFAULT_STATUS_BAR_ITEMS } from '../../status-bar/status-bar-defaults'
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

  it('disables all 12 external status-bar quota providers when pelagoEnabledExternalAgents is empty while preserving chrome items', () => {
    expect(EXTERNAL_STATUS_BAR_USAGE_PROVIDERS).toHaveLength(12)
    expect(hasAnyEnabledExternalAgents([])).toBe(false)
    expect(hasAnyEnabledExternalAgents(undefined)).toBe(false)
    for (const provider of EXTERNAL_STATUS_BAR_USAGE_PROVIDERS) {
      expect(isStatusBarProviderAllowedByPelagoPolicy(provider, [])).toBe(false)
      expect(isStatusBarProviderAllowedByPelagoPolicy(provider, undefined)).toBe(false)
      expect(isStatusBarProviderAllowedByPelagoPolicy(provider, ['pelago-direct'])).toBe(false)
    }
    const chromeItems = DEFAULT_STATUS_BAR_ITEMS.filter(
      (item) =>
        !EXTERNAL_STATUS_BAR_USAGE_PROVIDERS.includes(
          item as (typeof EXTERNAL_STATUS_BAR_USAGE_PROVIDERS)[number]
        )
    )
    expect(chromeItems).toEqual(['ssh', 'resource-usage', 'ports', 'git-blame'])
    for (const chrome of chromeItems) {
      expect(isStatusBarProviderAllowedByPelagoPolicy(chrome, [])).toBe(true)
    }
  })

  it('enables only the matching status-bar quota provider(s) for explicitly opted-in external agents', () => {
    expect(hasAnyEnabledExternalAgents(['claude'])).toBe(true)
    const allowedForClaude = EXTERNAL_STATUS_BAR_USAGE_PROVIDERS.filter((provider) =>
      isStatusBarProviderAllowedByPelagoPolicy(provider, ['claude'])
    )
    expect(allowedForClaude).toEqual(['claude'])

    expect(isStatusBarProviderAllowedByPelagoPolicy('claude', ['claude-agent-teams'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('opencode-go', ['opencode'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('opencode-go', ['opencode2'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('deepseek', ['dsh'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('deepseek', ['reasonix'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('cursor', ['cursor'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('cursor', ['claude'])).toBe(false)
    expect(isStatusBarProviderAllowedByPelagoPolicy('copilot', ['copilot'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('copilot', ['claude'])).toBe(false)
    expect(isStatusBarProviderAllowedByPelagoPolicy('kimi', ['kimi'])).toBe(true)
    expect(isStatusBarProviderAllowedByPelagoPolicy('kimi', ['claude'])).toBe(false)
  })

  it('always allows pelago-direct for bot pickers, hides unenabled external agents, and preserves saved config values', () => {
    expect(isBotAgentAllowedByPelagoPolicy('pelago-direct', [])).toBe(true)
    expect(isBotAgentAllowedByPelagoPolicy('pelago-direct', undefined)).toBe(true)
    for (const agent of BOT_AGENTS) {
      if (agent !== 'pelago-direct') {
        expect(isBotAgentAllowedByPelagoPolicy(agent, [])).toBe(false)
      }
    }
    expect(isBotAgentAllowedByPelagoPolicy('claude', ['claude'])).toBe(true)
    expect(isBotAgentAllowedByPelagoPolicy('cursor', ['claude'])).toBe(false)

    expect(filterBotAgentsByPelagoPolicy(BOT_AGENTS, [])).toEqual(['pelago-direct'])
    expect(filterBotAgentsByPelagoPolicy(BOT_AGENTS, ['claude', 'cursor'])).toEqual([
      'pelago-direct',
      'claude',
      'cursor'
    ])
    expect(filterBotAgentsByPelagoPolicy(BOT_AGENTS, [], ['opencode'])).toEqual([
      'pelago-direct',
      'opencode'
    ])
  })

  it('gates Settings -> Accounts provider sections and Settings -> Stats usage tabs strictly by pelagoEnabledExternalAgents', () => {
    expect(isAccountProviderAllowedByPelagoPolicy('claude', [])).toBe(false)
    expect(isAccountProviderAllowedByPelagoPolicy('codex', [])).toBe(false)
    expect(isAccountProviderAllowedByPelagoPolicy('opencode', [])).toBe(false)
    expect(isAccountProviderAllowedByPelagoPolicy('devin', [])).toBe(false)
    expect(isAccountProviderAllowedByPelagoPolicy('deepseek', [])).toBe(false)

    expect(isAccountProviderAllowedByPelagoPolicy('claude', ['claude'])).toBe(true)
    expect(isAccountProviderAllowedByPelagoPolicy('opencode', ['opencode2'])).toBe(true)
    expect(isAccountProviderAllowedByPelagoPolicy('devin', ['devin'])).toBe(true)
    expect(isAccountProviderAllowedByPelagoPolicy('deepseek', ['reasonix'])).toBe(true)
    expect(isAccountProviderAllowedByPelagoPolicy('cursor', ['claude'])).toBe(false)

    expect(isStatsUsageTabAllowedByPelagoPolicy('claude', [])).toBe(false)
    expect(isStatsUsageTabAllowedByPelagoPolicy('codex', [])).toBe(false)
    expect(isStatsUsageTabAllowedByPelagoPolicy('opencode', [])).toBe(false)
    expect(isStatsUsageTabAllowedByPelagoPolicy('muse', [])).toBe(false)
    expect(isStatsUsageTabAllowedByPelagoPolicy('grok', [])).toBe(false)

    expect(isStatsUsageTabAllowedByPelagoPolicy('claude', ['claude-agent-teams'])).toBe(true)
    expect(isStatsUsageTabAllowedByPelagoPolicy('opencode', ['opencode'])).toBe(true)
    expect(isStatsUsageTabAllowedByPelagoPolicy('grok', ['grok'])).toBe(true)
    expect(isStatsUsageTabAllowedByPelagoPolicy('muse', ['claude'])).toBe(false)
  })
})
