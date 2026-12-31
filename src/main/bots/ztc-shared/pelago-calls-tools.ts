// Synchronous predicate for whether an employee's engine calls Pelago's own tools directly instead of CLI commands.
import { TOOL_ENTRANCE_ENGINES } from '../../../shared/ztc-bots/pelago-tool-entrance'

let cachedToolEntranceEnabled = false

/** Records the latest company `toolEntranceEnabled` setting from the default bots root. */
export function recordToolEntranceEnabled(enabled: boolean): void {
  cachedToolEntranceEnabled = enabled === true
}

/** Updates the cached switch when `botsRoot` matches the host's default bots root, returning `defaults` unchanged. */
export function recordDefaultRootToolEntrance<T extends { toolEntranceEnabled: boolean }>(
  botsRoot: string,
  defaultRoot: string,
  defaults: T
): T {
  if (botsRoot === defaultRoot) {
    cachedToolEntranceEnabled = defaults.toolEntranceEnabled === true
  }
  return defaults
}

/** Returns the last recorded default-root `toolEntranceEnabled` flag (`false` when unread or unreadable). */
export function isToolEntranceEnabledCached(): boolean {
  return cachedToolEntranceEnabled
}

/** Resets (or explicitly sets) the cached switch for unit tests. */
export function resetToolEntranceEnabledCache(enabled = false): void {
  cachedToolEntranceEnabled = enabled === true
}

/** True when prompts for `agent` should instruct calling Pelago tools directly instead of `pelago` CLI commands. */
export function callsPelagoTools(agent: string | null | undefined): boolean {
  if (!agent) {
    return false
  }
  if (agent === 'pelago-direct') {
    return true
  }
  return TOOL_ENTRANCE_ENGINES.has(agent) && cachedToolEntranceEnabled
}

/** True when `agent` calls Pelago tools through the external tool entrance (rather than built-in Pelago Direct). */
export function usesToolEntrancePromptFallback(agent: string | null | undefined): boolean {
  return Boolean(agent && agent !== 'pelago-direct' && callsPelagoTools(agent))
}
