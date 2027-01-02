// Notes down what the owner registers by another way than the dialog for company tools: the long form of a saved
// key, the catalog, and servers taken over from other AI programs. What nobody noted down stays unknown in the table.
import type { PelagoCredentialVaultSummary } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { companyToolStates } from './pelago-company-tool-state'

export function noteServersRegisteredByOwner(servers: readonly { id: string }[]): void {
  for (const { id } of servers) {
    companyToolStates().added({ kind: 'tool_server', id }, null)
  }
}

export function noteEntryRegisteredByOwner({ id, computer, toolServer }: PelagoCredentialVaultSummary): void {
  if (!toolServer) {
    companyToolStates().added({ kind: computer ? 'computer' : 'web_service', id }, null)
  }
}
