// ZTC shared defaults for bot host MCP inheritance, per-bot MCP exclusions, and Google authorization.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/**
 * Bots inherit the host's Settings -> MCP Servers (including workspace-scoped entries) by default
 * unless explicitly opted out (`hostMcpServers: false`).
 */
export function ztcBotHostMcpEnabled(hostMcpServers: boolean | undefined): boolean {
  return hostMcpServers !== false
}

/**
 * Bots inherit the host's signed-in Google accounts by default unless explicitly opted out
 * (`google: false`).
 */
export function ztcBotGoogleEnabled(google: boolean | undefined): boolean {
  return google !== false
}

export const ZtcBotDisabledHostMcpIdsSchema = lazyZodSchema(() =>
  z.array(z.string().min(1).max(128)).max(200).optional().catch(undefined)
)

/**
 * Whether a single host MCP server is muted on a specific bot (matched by stable server id or name).
 */
export function ztcIsHostMcpDisabledForBot(
  serverId: string | null | undefined,
  serverName: string,
  disabledIds: readonly string[] | undefined
): boolean {
  if (!disabledIds || disabledIds.length === 0) {
    return false
  }
  return disabledIds.some(
    (entry) => entry === serverName || (serverId != null && entry === serverId)
  )
}

/**
 * Toggles one host MCP server id in a bot's `disabledHostMcpIds` exclusion list.
 */
export function ztcToggleDisabledHostMcpId(
  current: readonly string[] | undefined,
  serverId: string,
  disabled: boolean
): string[] | undefined {
  const next = new Set(current ?? [])
  if (disabled) {
    next.add(serverId)
  } else {
    next.delete(serverId)
  }
  return next.size > 0 ? [...next] : undefined
}
