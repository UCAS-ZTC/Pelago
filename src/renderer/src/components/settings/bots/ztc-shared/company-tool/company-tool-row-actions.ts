// What the owner can do with one line of the table, for each kind of tool where it is kept.
import { ownBotHost } from '@/lib/bot-hosts'
import { removeMcpServer } from '@/runtime/mcp-servers/mcp-servers-client'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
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
