// Fail-open capability flags controlling optional connected-service sections in bot standing instructions.

/**
 * Tri-state capability flags for Category (b) prompt gating:
 * - `true`: confirmed connected / enabled -> include section
 * - `false`: confirmed disconnected / disabled -> omit section
 * - `undefined`: state unavailable or read failed -> fail-open (include section)
 */
export type BotPromptCapabilities = Readonly<{
  webAccess?: boolean
  controlledBrowser?: boolean
  chatAppConnected?: boolean
  hasA2aPeers?: boolean
  hasSavedServices?: boolean
  hasGitRepos?: boolean
}>

export const isCapabilityVisible = (flag: boolean | undefined): boolean => flag !== false

const encodeFlag = (flag: boolean | undefined): '0' | '1' => (flag === false ? '0' : '1')

/** Stable cache-key suffix for `botRulesSections` so identical capability visibility shares frozen objects. */
export function botPromptCapabilitiesCacheKey(
  capabilities?: BotPromptCapabilities | null
): string {
  if (!capabilities) {
    return '111111'
  }
  return [
    encodeFlag(capabilities.webAccess),
    encodeFlag(capabilities.controlledBrowser),
    encodeFlag(capabilities.chatAppConnected),
    encodeFlag(capabilities.hasA2aPeers),
    encodeFlag(capabilities.hasSavedServices),
    encodeFlag(capabilities.hasGitRepos)
  ].join('')
}
