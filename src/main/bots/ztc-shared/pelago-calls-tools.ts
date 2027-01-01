// Whether an employee's chat calls Pelago's own tools itself or types commands: the one question behind every host text
// that names one of the two.
import { TOOL_ENTRANCE_ENGINES } from '../../../shared/ztc-bots/pelago-tool-entrance'
import {
  chatBeingWrittenFor,
  chatHasToolEntrance
} from '../../pelago-tools/entrance/tool-entrance-chats'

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

/**
 * True when a text for `agent` should name Pelago's tools instead of `pelago` commands. Name the chat wherever it is
 * known: one whose engine started without the tools keeps to the commands until it starts again. Without it the text
 * names the tools, and the chat's next turn says what to do where they are missing (`toolWayNote`).
 */
export function callsPelagoTools(
  agent: string | null | undefined,
  sessionId: string | null | undefined = chatBeingWrittenFor()
): boolean {
  if (!agent) {
    return false
  }
  if (agent === 'pelago-direct') {
    return true
  }
  return (
    TOOL_ENTRANCE_ENGINES.has(agent) &&
    cachedToolEntranceEnabled &&
    chatHasToolEntrance(sessionId) !== false
  )
}

/** True when the text names tools the chat may turn out not to have, so that it names the command as well. */
export function usesToolEntrancePromptFallback(
  agent: string | null | undefined,
  sessionId?: string | null
): boolean {
  return Boolean(
    agent &&
      agent !== 'pelago-direct' &&
      callsPelagoTools(agent, sessionId) &&
      chatHasToolEntrance(sessionId) !== true
  )
}
