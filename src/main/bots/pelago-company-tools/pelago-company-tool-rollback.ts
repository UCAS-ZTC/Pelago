// Undoes the owner's yes to a new company tool: the tool goes, and its password with it.
import { removeMcpServer } from '../../mcp-servers/mcp-host-list'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../pelago-vault/pelago-credential-vault-store'
import { companyToolContext } from './pelago-company-tool-context'
import { companyToolStates } from './pelago-company-tool-state'

/** Removes a server from this computer's list, its saved passwords, and any standing permissions. */
export async function removeToolServer(
  serverId: string,
  store: PelagoCredentialVaultStore = getHostPelagoCredentialVaultStore(),
  listFolder: string = mcpHostListFolder(),
  onRemoved?: (serverId: string) => Promise<unknown>
): Promise<void> {
  await removeMcpServer(serverId, listFolder)
  companyToolStates().forget({ kind: 'tool_server', id: serverId })
  // Whatever goes wrong here, the passwords below still have to go.
  try {
    await onRemoved?.(serverId)
  } catch (error) {
    console.warn('[company-tools] could not clear standing permissions for removed tool server', error)
  }
  try {
    const { entries } = await store.listEntries()
    for (const { id } of entries.filter(({ toolServer }) => toolServer?.serverId === serverId)) {
      await store.deleteEntry(id)
    }
  } catch (error) {
    console.warn('[company-tools] a removed tool server left its password behind', error)
  }
}

/** Removes a host tool server along with its standing permissions and saved credentials. */
export function removeHostToolServer(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg'>,
  serverId: string
): Promise<void> {
  return removeToolServer(serverId, undefined, undefined, (id) =>
    runtime.pelagoOrg.onToolServerDeleted(id)
  )
}

export async function rollbackCompanyTool(
  runtime: OrcaRuntimeService,
  before: Record<string, unknown>,
  after: Record<string, unknown>
): Promise<void> {
  const { id, kind } = after
  if (before.changes || typeof id !== 'string') {
    throw new InvalidArgumentError(
      'A change of a tool cannot be taken back here, since its former password is gone. Change it in Pelago.'
    )
  }
  const context = companyToolContext(runtime)
  if (kind === 'tool_server') {
    await removeToolServer(id, context.store, context.listFolder, (serverId) =>
      runtime.pelagoOrg.onToolServerDeleted(serverId)
    )
    context.changed('tool_servers')
    return
  }
  await context.store.deleteEntry(id)
  context.changed('vault')
}
