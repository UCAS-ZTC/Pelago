// What saving and trying a company tool needs from the host; tests bring their own.
import type { PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { CompanyToolLocale } from './pelago-company-tool-words'

export type CompanyToolContext = {
  store: PelagoCredentialVaultStore
  /** Where this computer's list of tool servers lies. */
  listFolder: string
  locale: CompanyToolLocale
  /** Tells windows and running chats that saved services or tool servers changed. */
  changed: (what: 'vault' | 'tool_servers') => void
  signal?: AbortSignal
}

export function companyToolContext(runtime: OrcaRuntimeService, signal?: AbortSignal): CompanyToolContext {
  return {
    store: getHostPelagoCredentialVaultStore(),
    listFolder: mcpHostListFolder(),
    locale: resolveHostDigestLocale(runtime),
    changed: (what) => {
      runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      if (what === 'tool_servers') {
        runtime.notifyMcpServersChanged()
      }
    },
    ...(signal ? { signal } : {})
  }
}
