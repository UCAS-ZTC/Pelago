// Plan A-aware Settings search entry filters for Agents and Accounts sections.
import {
  hasAnyEnabledExternalAgents,
  isAccountProviderAllowedByPelagoPolicy
} from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getAccountsClaudeSearchEntries } from '../accounts/accounts-claude-search'
import { getAccountsCopilotSearchEntries } from '../accounts/accounts-copilot-search'
import {
  getAccountsAntigravitySearchEntries,
  getAccountsCodexSearchEntries,
  getAccountsCursorSearchEntries,
  getAccountsDeepSeekSearchEntries,
  getAccountsGrokSearchEntries,
  getAccountsLocationSearchEntries,
  getAccountsOpencodeSearchEntries,
  getAccountsZcodePlanSearchEntries
} from '../accounts/accounts-search'
import {
  AGENT_DEFAULT_SURFACE_SECTION_ID,
  getAgentsPaneSearchEntries
} from '../agents/agents-search'
import { getAgentCacheTimerSearchEntries } from '../agents/behavior/agent-cache-timer-search'
import { getAgentCliUpdateCheckTitle } from '../agents/behavior/agent-cli-update-check-copy'
import { getAgentStatusHooksTitle } from '../agents/behavior/agent-status-hooks-copy'
import { getClaudeSubagentNavigationTitle } from '../agents/behavior/claude-subagent-navigation-copy'
import { getCodexHistorySharingTitle } from '../agents/behavior/codex-history-sharing-copy'
import type { SettingsSearchEntry } from '../search/settings-search'

export function buildPlanAAgentsSearchEntries(args: {
  isWebClient: boolean
  isLocalWindowsHost: boolean
  enabledExternalAgents?: readonly TuiAgent[] | null
}): SettingsSearchEntry[] {
  const hasExternalAgents = hasAnyEnabledExternalAgents(args.enabledExternalAgents)
  const baseEntries = getAgentsPaneSearchEntries({
    includeAgentAwake: !args.isWebClient,
    includeAgentChatChoice: !args.isWebClient && hasExternalAgents,
    includeAgentRuntime: args.isLocalWindowsHost,
    includeAgentWorkspaceTrust: !args.isWebClient && hasExternalAgents,
    includeDeleteAgentHistory: !args.isWebClient,
    includeCodexTerminalServerIsolation: !args.isWebClient && hasExternalAgents,
    enabledExternalAgents: args.enabledExternalAgents ?? []
  })
  if (hasExternalAgents) {
    return baseEntries
  }
  const hiddenExternalTitles = new Set<string>([
    getAgentStatusHooksTitle(),
    getAgentCliUpdateCheckTitle(),
    getClaudeSubagentNavigationTitle(),
    getCodexHistorySharingTitle(),
    ...getAgentCacheTimerSearchEntries().map((entry) => entry.title)
  ])
  return baseEntries.filter(
    (entry) =>
      (!('id' in entry) || entry.id !== 'claude-subagent-navigation') &&
      entry.targetSectionId !== AGENT_DEFAULT_SURFACE_SECTION_ID &&
      !hiddenExternalTitles.has(entry.title)
  )
}

export const PELAGO_WORKSPACE_SEARCH_TARGET_IDS = {
  imBridge: 'pelago-workspace-jump-im-bridge',
  a2a: 'pelago-workspace-jump-a2a',
  vault: 'pelago-workspace-jump-vault',
  pipelines: 'pelago-workspace-jump-pipelines'
} as const

export function buildPelagoWorkspaceSearchEntries(t: Translate = translate): SettingsSearchEntry[] {
  return [
    {
      targetSectionId: PELAGO_WORKSPACE_SEARCH_TARGET_IDS.imBridge,
      title: t('pelago.settings.search.imChannelsTitle', 'Feishu / Telegram IM Channels'),
      description: t(
        'pelago.settings.search.imChannelsDesc',
        'Configure Feishu long connection or Telegram Bot polling for zero-public-IP mobile remote control.'
      ),
      keywords: [
        'im',
        'im bridge',
        'im channels',
        'feishu',
        'lark',
        'telegram',
        '飞书',
        '飞书通道',
        '手机遥控',
        'im 通道'
      ]
    },
    {
      targetSectionId: PELAGO_WORKSPACE_SEARCH_TARGET_IDS.a2a,
      title: t('pelago.settings.search.a2aTitle', 'Cross-Team A2A'),
      description: t(
        'pelago.settings.search.a2aDesc',
        'Expose verified read-only SOP skills and connect external A2A peer teams.'
      ),
      keywords: ['a2a', 'agent card', 'cross-team', '跨团队', '对端团队']
    },
    {
      targetSectionId: PELAGO_WORKSPACE_SEARCH_TARGET_IDS.vault,
      title: t('pelago.settings.search.vaultTitle', 'Tools and keys'),
      description: t(
        'pelago.settings.search.vaultDesc',
        'Servers, web services, passwords and keys that employees may use, stored encrypted on this computer.'
      ),
      keywords: ['tool', 'server', 'vps', 'ssh', 'password', 'key', '工具', '服务器', '密码', '密钥', '伺服器', '密碼', '金鑰', 'vault', 'credential', 'credentials', '凭据', '凭据档案', '凭据库', '钥匙串']
    },
    {
      targetSectionId: PELAGO_WORKSPACE_SEARCH_TARGET_IDS.pipelines,
      title: t('pelago.settings.search.pipelinesTitle', 'Workflows'),
      description: t(
        'pelago.settings.search.pipelinesDesc',
        'Have several employees do a job in fixed steps, with checks and a redo when a check fails.'
      ),
      keywords: ['sop', 'pipeline', 'pipelines', 'workflow', '产线', '流水线', '自动化']
    }
  ]
}

export function buildPlanAAccountsSearchEntries(
  enabledExternalAgents?: readonly TuiAgent[] | null,
  t: Translate = translate
): SettingsSearchEntry[] {
  const hasExternalAgents = hasAnyEnabledExternalAgents(enabledExternalAgents)
  const entries: SettingsSearchEntry[] = [
    {
      title: t('pelago.accounts.modelFabricTitle', 'Pelago Model Routing Center & API Keys'),
      description: t(
        'pelago.accounts.modelFabricDesc',
        'Manage API keys, custom addresses, local Ollama models, and backup model groups for DeepSeek, OpenAI, Anthropic, Gemini, MiniMax, and Qwen in Shared Brain → Model Routing Center.'
      ),
      keywords: [
        'model routing center',
        'model routing',
        'api key',
        'deepseek',
        'openai',
        'anthropic',
        'gemini',
        'minimax',
        'qwen',
        'ollama'
      ]
    }
  ]
  if (hasExternalAgents) {
    entries.push(...getAccountsLocationSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('claude', enabledExternalAgents)) {
    entries.push(...getAccountsClaudeSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('codex', enabledExternalAgents)) {
    entries.push(...getAccountsCodexSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('opencode', enabledExternalAgents)) {
    entries.push(...getAccountsOpencodeSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('grok', enabledExternalAgents)) {
    entries.push(...getAccountsGrokSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('antigravity', enabledExternalAgents)) {
    entries.push(...getAccountsAntigravitySearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('cursor', enabledExternalAgents)) {
    entries.push(...getAccountsCursorSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('copilot', enabledExternalAgents)) {
    entries.push(...getAccountsCopilotSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('zcode', enabledExternalAgents)) {
    entries.push(...getAccountsZcodePlanSearchEntries())
  }
  if (isAccountProviderAllowedByPelagoPolicy('deepseek', enabledExternalAgents)) {
    entries.push(...getAccountsDeepSeekSearchEntries())
  }
  return entries
}
