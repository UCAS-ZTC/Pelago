import { isStatusBarProviderAllowedByPelagoPolicy } from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { StatusBarItem } from '../../../../../shared/ui-chrome/ui-chrome-types'

// Hide missing CLI items and toggles after detection; unknown detection preserves them to avoid cold-start flicker.
const CLI_GATED_ITEMS: ReadonlySet<StatusBarItem> = new Set([
  'claude',
  'codex',
  'antigravity',
  'kimi',
  'grok',
  'zcode',
  'muse'
])

export function isStatusBarItemAvailable(
  id: StatusBarItem,
  detectedAgentIds: TuiAgent[] | null,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  if (!isStatusBarProviderAllowedByPelagoPolicy(id, enabledExternalAgents ?? [])) {
    return false
  }
  if (!CLI_GATED_ITEMS.has(id)) {
    return true
  }
  if (detectedAgentIds === null) {
    return true
  }
  return detectedAgentIds.includes(id as TuiAgent)
}

/** A saved ZCode Coding Plan key establishes usage independently of CLI detection when ZCode is allowed. */
export function isZcodeStatusBarItemAvailable(
  detectedAgentIds: TuiAgent[] | null,
  zcodePlanApiKeyConfigured: boolean | undefined,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  const effectiveExternal = enabledExternalAgents ?? []
  if (!isStatusBarProviderAllowedByPelagoPolicy('zcode', effectiveExternal)) {
    return false
  }
  return (
    zcodePlanApiKeyConfigured === true ||
    isStatusBarItemAvailable('zcode', detectedAgentIds, effectiveExternal)
  )
}
