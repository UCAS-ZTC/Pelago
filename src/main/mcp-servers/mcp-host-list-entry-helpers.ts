// Pure entry normalization, view mapping, and version hashing helpers for the host MCP server list.
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { BotOwnTool, BotToolServer } from '../../shared/bot-tools'
import {
  mcpAgentFilesFrom,
  type McpAgentFiles,
  type McpServer
} from '../../shared/mcp-servers/mcp-servers'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { botToolCredentialsFingerprint } from '../bots/bot-tool-credentials'
import type { BotToolEntry } from '../bots/bot-tool-entry-extras'
import { hostToolAudienceOf } from './mcp-host-list-audience'
import { mcpServerSettingsOf as settingsOf } from './mcp-host-list-launch'
import { pluginViewOf } from './mcp-plugin-server-mark'

const AgentFilesSchema = lazyZodSchema(() => z.record(z.string(), z.unknown()))
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

export type HostEntry = BotToolEntry & { id: string }

export function hostEntryViewOf(entry: HostEntry, { signIn, ...tool }: BotOwnTool): McpServer {
  const forWhom = hostToolAudienceOf(entry.extras)
  return {
    ...settingsOf(entry.extras),
    id: entry.id,
    name: tool.name,
    detail: tool.detail,
    transport: 'url' in entry.server ? 'http' : 'command',
    remote: tool.remote,
    ...(signIn ? { signIn } : {}),
    ...(forWhom.who !== 'everyone' ? { forWhom } : {}),
    ...pluginViewOf(entry.extras)
  }
}

/** Every entry with a unique id; one missing or repeated (an edit outside Orca) gets a new one. */
export function ensureHostEntryIds(
  entries: readonly BotToolEntry[]
): { entries: HostEntry[]; assigned: boolean } {
  const seen = new Set<string>()
  let assigned = false
  const out = entries.map((entry): HostEntry => {
    const id = entry.extras.id
    if (typeof id === 'string' && ID_PATTERN.test(id) && !seen.has(id)) {
      seen.add(id)
      return { ...entry, id }
    }
    assigned = true
    const fresh = randomUUID()
    seen.add(fresh)
    return { ...entry, id: fresh, extras: { ...entry.extras, id: fresh } }
  })
  return { entries: out, assigned }
}

/** The file's `agentFiles`: which agents' own MCP file the user let Orca keep its servers in. */
export function agentFilesOf(file: Readonly<Record<string, unknown>>): McpAgentFiles {
  const stored = AgentFilesSchema.safeParse(file.agentFiles).data ?? {}
  return mcpAgentFilesFrom((agent) => stored[agent] === true)
}

export function hostServerVersion(folder: string, server: BotToolServer): string {
  const cred = 'url' in server ? server.credential : undefined
  return createHash('sha256')
    .update(JSON.stringify(server))
    .update(botToolCredentialsFingerprint(folder, new Set(cred ? [cred] : [])))
    .digest('hex')
}
