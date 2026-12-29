// What the owner can do with one line of the table, for each kind of tool where it is kept.
import {
  allowPelagoStandingPermission,
  findToolServerStandingPermission,
  listPelagoStandingPermissions,
  revokePelagoStandingPermission
} from '@/components/pelago-org/pelago-standing-client'
import { ownBotHost } from '@/lib/bot-hosts'
import { removeMcpServer } from '@/runtime/mcp-servers/mcp-servers-client'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import {
  isSameVaultCall,
  PELAGO_VAULT_STANDING_METHODS,
  type PelagoVaultStandingCall
} from '../../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoStandingPermission } from '../../../../../../../shared/ztc-bots/pelago-standing-permission'
import { deletePelagoVaultEntry, upsertPelagoVaultEntry } from '../pelago-credential-vault-client'
import { tryCompanyTool } from './company-tool-client'

export async function deleteCompanyTool({ id, kind }: PelagoCompanyToolRow): Promise<void> {
  await (kind === 'tool_server'
    ? removeMcpServer(ownBotHost().target, id)
    : deletePelagoVaultEntry(id))
}

/** Forgets which machine this was: the next one that answers is taken for the right one. */
export async function trustServerAgain(entry: PelagoCredentialVaultSummary): Promise<void> {
  if (!entry.computer) {
    return
  }
  await upsertPelagoVaultEntry({
    id: entry.id,
    label: entry.label,
    category: entry.category,
    serviceName: entry.serviceName,
    computer: { ...entry.computer, hostKey: null }
  })
  await tryCompanyTool({ id: entry.id, kind: 'computer' })
}

function mutableMainCall(entry: PelagoCredentialVaultSummary | null): PelagoVaultStandingCall | null {
  const main = entry?.proxy?.mainCall
  if (!main) {
    return null
  }
  const method = PELAGO_VAULT_STANDING_METHODS.find((allowed) => allowed === main.method)
  return method ? { method, address: main.address } : null
}

export function canToggleCompanyToolNoAsk(
  tool: PelagoCompanyToolRow,
  entry: PelagoCredentialVaultSummary | null
): boolean {
  if (tool.state === 'waiting_for_owner') {
    return false
  }
  if (tool.kind === 'tool_server') {
    return true
  }
  if (tool.kind === 'computer') {
    return Boolean(entry?.computer)
  }
  return mutableMainCall(entry) !== null
}

/** Toggles "Does not ask you" vs "Asks you before changes" for a server, web service, or tool server. */
export async function setCompanyToolNoAsk(input: {
  tool: PelagoCompanyToolRow
  entry: PelagoCredentialVaultSummary | null
  standing: readonly PelagoStandingPermission[]
  allow: boolean
}): Promise<void> {
  const { tool, entry, standing, allow } = input
  if (tool.kind === 'tool_server') {
    if (allow) {
      await allowPelagoStandingPermission({
        botId: null,
        what: { kind: 'tool', serverId: tool.id, serverName: tool.name, tool: null }
      })
      return
    }
    const existing =
      findToolServerStandingPermission(standing, tool.id) ??
      findToolServerStandingPermission((await listPelagoStandingPermissions()) ?? [], tool.id)
    if (!existing) {
      throw new Error('Standing permission not found.')
    }
    await revokePelagoStandingPermission(existing.id)
    return
  }
  if (tool.kind === 'computer' && entry?.computer) {
    await upsertPelagoVaultEntry({
      id: entry.id,
      label: entry.label,
      category: entry.category,
      serviceName: entry.serviceName,
      computer: { ...entry.computer, use: allow ? 'free' : 'ask' }
    })
    return
  }
  const main = mutableMainCall(entry)
  if (tool.kind === 'web_service' && entry && main) {
    const existing = entry.standingCalls ?? []
    const nextCalls = allow
      ? existing.some((call) => isSameVaultCall(call, main))
        ? existing
        : [...existing, main]
      : existing.filter((call) => !isSameVaultCall(call, main))
    await upsertPelagoVaultEntry({
      id: entry.id,
      label: entry.label,
      category: entry.category,
      serviceName: entry.serviceName,
      standingCalls: nextCalls
    })
  }
}
