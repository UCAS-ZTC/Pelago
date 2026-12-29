// Listing (merged with vault standing calls & free servers), allowing, and revoking standing permissions.
import type {
  PelagoStandingPermission,
  PelagoStandingWhat
} from '../../../shared/ztc-bots/pelago-standing-permission'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { readHostServerDigests } from '../../mcp-servers/mcp-host-list-launch'
import { isSecretReadingMcpTool } from '../../pelago-direct/pelago-direct-mcp-readonly'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../pelago-vault/pelago-credential-vault-store'
import type { StoredStandingPermission } from './pelago-standing-permission-queries'
import {
  serverStandingId,
  serviceCallHash,
  serviceStandingId
} from './pelago-standing-permission-use-buffer'

export type StandingPermissionDeps = {
  vaultStore?: PelagoCredentialVaultStore
  hostListFolder?: string
}

export async function listAllStandingPermissions(
  runtime: OrcaRuntimeService,
  deps: StandingPermissionDeps = {}
): Promise<PelagoStandingPermission[]> {
  const vaultStore = deps.vaultStore ?? getHostPelagoCredentialVaultStore()
  const hostFolder = deps.hostListFolder ?? mcpHostListFolder()
  const [rows, hostServers, vault] = await Promise.all([
    runtime.pelagoOrg.listStandingPermissions
      ? runtime.pelagoOrg.listStandingPermissions()
      : Promise.resolve([]),
    readHostServerDigests(hostFolder).catch((error: unknown) => {
      console.warn('[standing] tool list not read', error)
      return null
    }),
    vaultStore.listEntries().catch(() => ({ available: false, protection: null, entries: [] }))
  ])
  const bots = new Map(runtime.bots.list().map((bot) => [bot.id, bot.name]))
  const permissions: PelagoStandingPermission[] = []

  for (const row of rows) {
    const bot =
      row.botId && bots.has(row.botId) ? { id: row.botId, name: bots.get(row.botId)! } : null
    if (row.botId !== null && !bot) {
      continue
    }
    if (row.kind === 'work') {
      permissions.push({
        id: row.id,
        bot,
        what: { kind: 'work' },
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt,
        uses: row.uses
      })
      continue
    }
    const live = row.serverId ? hostServers?.get(row.serverId) : undefined
    // While the tool list cannot be read, what was allowed is still shown, so that it can be taken back.
    const isStale = !live || !row.serverDigest || live.digest !== row.serverDigest
    if (!row.serverId || (hostServers !== null && isStale)) {
      continue
    }
    permissions.push({
      id: row.id,
      bot,
      what: {
        kind: 'tool',
        serverId: row.serverId,
        serverName: live?.title || row.serverName || live?.name || row.serverId,
        tool: row.toolName
      },
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      uses: row.uses
    })
  }

  for (const entry of vault.entries) {
    if (entry.toolServer) {
      continue
    }
    if (entry.proxy?.enabled && entry.standingCalls?.length) {
      for (const call of entry.standingCalls) {
        permissions.push({
          id: serviceStandingId(entry.id, call),
          bot: null,
          what: {
            kind: 'service',
            entryId: entry.id,
            name: entry.label,
            address: `${call.method} ${call.address}`
          },
          createdAt: entry.createdAt,
          lastUsedAt: null,
          uses: 0
        })
      }
    }
    if (entry.computer?.use === 'free') {
      permissions.push({
        id: serverStandingId(entry.id),
        bot: null,
        what: { kind: 'server', entryId: entry.id, name: entry.label },
        createdAt: entry.createdAt,
        lastUsedAt: null,
        uses: 0
      })
    }
  }
  return permissions
}

export async function allowStandingPermission(
  runtime: OrcaRuntimeService,
  input: { botId: string | null; what: PelagoStandingWhat },
  deps: StandingPermissionDeps = {}
): Promise<PelagoStandingPermission> {
  const botRecord = input.botId
    ? (runtime.bots.list().find((entry) => entry.id === input.botId) ?? null)
    : null
  if (input.botId !== null && !botRecord) {
    throw new InvalidArgumentError(`Employee not found: ${input.botId}`)
  }
  const hostFolder = deps.hostListFolder ?? mcpHostListFolder()
  let saved: StoredStandingPermission
  if (input.what.kind === 'tool') {
    if (input.what.tool && isSecretReadingMcpTool(input.what.tool)) {
      throw new InvalidArgumentError(
        'Tools that read passwords, tokens, or secrets always ask and cannot be allowed for good.'
      )
    }
    const live = (await readHostServerDigests(hostFolder).catch(() => new Map())).get(
      input.what.serverId
    )
    if (!live) {
      throw new InvalidArgumentError('This tool server is no longer on this computer.')
    }
    saved = await runtime.pelagoOrg.upsertStandingPermission({
      botId: input.botId,
      kind: 'tool',
      serverId: live.id,
      serverName: live.title || input.what.serverName,
      serverDigest: live.digest,
      toolName: input.what.tool
    })
  } else {
    saved = await runtime.pelagoOrg.upsertStandingPermission({ botId: input.botId, kind: 'work' })
  }
  runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  return {
    id: saved.id,
    bot: botRecord ? { id: botRecord.id, name: botRecord.name } : null,
    what:
      saved.kind === 'tool'
        ? {
            kind: 'tool',
            serverId: saved.serverId!,
            serverName: saved.serverName!,
            tool: saved.toolName
          }
        : { kind: 'work' },
    createdAt: saved.createdAt,
    lastUsedAt: saved.lastUsedAt,
    uses: saved.uses
  }
}

export async function revokeStandingPermission(
  runtime: OrcaRuntimeService,
  id: string,
  deps: StandingPermissionDeps = {}
): Promise<boolean> {
  const vaultStore = deps.vaultStore ?? getHostPelagoCredentialVaultStore()
  if (id.startsWith('server:')) {
    const entryId = id.slice('server:'.length)
    const revoked = Boolean(entryId && (await vaultStore.setComputerUse?.(entryId, 'ask')))
    if (revoked) {
      runtime.notifyBotsChanged?.({ kinds: ['settings'] })
    }
    return revoked
  }
  if (id.startsWith('service:')) {
    const rest = id.slice('service:'.length)
    const sep = rest.lastIndexOf(':')
    if (sep <= 0) {
      return false
    }
    const entryId = rest.slice(0, sep)
    const hash = rest.slice(sep + 1)
    const revoked = Boolean(
      entryId &&
        hash &&
        (await vaultStore.revokeStandingCall?.(entryId, (call) => serviceCallHash(call) === hash))
    )
    if (revoked) {
      runtime.notifyBotsChanged?.({ kinds: ['settings'] })
    }
    return revoked
  }
  const revoked = await runtime.pelagoOrg.deleteStandingPermission(id)
  if (revoked) {
    runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  }
  return revoked
}
