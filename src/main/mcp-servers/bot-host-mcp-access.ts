// A bot's reach to its host's MCP list, kept apart from the list's reader so the bots' own tool
// checks can ask without loading it.
import { mcpHostListFolder } from './mcp-host-list-folder'
import type { SessionHostMcpServers } from './session-mcp-tools'

/**
 * The host list a bot's token may reach while it opts in, with none of its
 * servers: Orca's own checks of the bot's tools grant its token again and must keep that access.
 */
export function botHostMcpAccess(
  hostMcpServers: boolean,
  folder?: string
): SessionHostMcpServers | undefined {
  if (!hostMcpServers) {
    return undefined
  }
  try {
    return { folder: folder ?? mcpHostListFolder(), servers: [] }
  } catch {
    return undefined
  }
}

/** A bot's muted host servers as one comparable text, whatever their order and case. */
export function excludeKeyOf(ids: readonly string[] | undefined): string {
  if (!ids?.length) {
    return ''
  }
  return [...ids]
    .map((id) => id.trim().toLowerCase())
    .sort()
    .join('\0')
}

/** Advances a launched host snapshot's epoch and exclusion baseline when an edit does not touch it. */
export function syncHostLaunchBaseline(
  host: { epoch: number; excludeIds?: readonly string[] },
  epoch: number,
  excludesChanged: boolean,
  effectiveExcludes: readonly string[] | undefined
): void {
  host.epoch = epoch
  if (excludesChanged) {
    host.excludeIds = effectiveExcludes?.length ? [...effectiveExcludes] : undefined
  }
}
