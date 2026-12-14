import type { RateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isAccountProviderAllowedByPelagoPolicy } from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { FeatureInteractionId } from '../../../../../shared/feature-education/interactions/feature-interaction-catalog'
import { matchesSettingsSearch } from '../search/settings-search'
import { getAccountsCopilotSearchEntries } from './accounts-copilot-search'
import {
  getAccountsCursorSearchEntries,
  getAccountsDeepSeekSearchEntries,
  getAccountsZcodePlanSearchEntries
} from './accounts-search'
import { CopilotAccountsSection } from './providers/CopilotAccountsSection'
import { CursorAccountsSection } from './providers/CursorAccountsSection'
import { DeepSeekAccountsSection } from './usage/DeepSeekAccountsSection'
import { ZcodePlanAccountsSection } from './usage/ZcodePlanAccountsSection'
import type { UsageCredentialHost } from './usage/usage-credential-host'
import type { UsageHostSettingsModel } from './usage/use-usage-host-settings'

export function renderAccountsUsageSections(options: {
  searchQuery: string
  accountOwnerKey: string
  isRemoteAccountScope: boolean
  readsOwnerGrokCursor: boolean
  enabledExternalAgents?: readonly TuiAgent[] | null
  usageCredentialHost: UsageCredentialHost
  usageHostSettings: UsageHostSettingsModel
  deepSeekRateLimits: RateLimitState['deepseek']
  recordFeatureInteraction: (feature: FeatureInteractionId) => void
}): (React.JSX.Element | null)[] {
  const {
    searchQuery,
    accountOwnerKey,
    readsOwnerGrokCursor,
    enabledExternalAgents,
    usageCredentialHost,
    usageHostSettings,
    deepSeekRateLimits
  } = options

  // MiniMax has no standalone TuiAgent CLI under Plan A (configured via Model Fabric API keys instead).
  return [
    readsOwnerGrokCursor &&
    isAccountProviderAllowedByPelagoPolicy('cursor', enabledExternalAgents) &&
    matchesSettingsSearch(searchQuery, getAccountsCursorSearchEntries()) ? (
      <CursorAccountsSection key="cursor" />
    ) : null,
    readsOwnerGrokCursor &&
    isAccountProviderAllowedByPelagoPolicy('copilot', enabledExternalAgents) &&
    matchesSettingsSearch(searchQuery, getAccountsCopilotSearchEntries()) ? (
      <CopilotAccountsSection key="copilot" />
    ) : null,
    isAccountProviderAllowedByPelagoPolicy('zcode', enabledExternalAgents) &&
    matchesSettingsSearch(searchQuery, getAccountsZcodePlanSearchEntries()) ? (
      <ZcodePlanAccountsSection
        key={`zcode:${accountOwnerKey}`}
        host={usageCredentialHost}
        usageSettings={usageHostSettings}
      />
    ) : null,
    isAccountProviderAllowedByPelagoPolicy('deepseek', enabledExternalAgents) &&
    matchesSettingsSearch(searchQuery, getAccountsDeepSeekSearchEntries()) ? (
      <DeepSeekAccountsSection
        key={`deepseek:${accountOwnerKey}`}
        host={usageCredentialHost}
        deepseekRateLimits={deepSeekRateLimits}
      />
    ) : null
  ]
}
