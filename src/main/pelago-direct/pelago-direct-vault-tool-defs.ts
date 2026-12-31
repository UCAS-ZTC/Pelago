// Flat 4-dialect tool definitions for Pelago Direct's built-in Controlled Credential Vault Proxy tools (P3-2 & R2-1).
import { mergeOrderedItems, mergeOrderedNames } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  cardIrToolsForGroup,
  cardToolNamesForGroup,
  type CardToolNameInGroup
} from '../pelago-tools'
import {
  PELAGO_DIRECT_SERVER_TOOL_NAMES,
  PELAGO_DIRECT_SERVER_TOOLS,
  type PelagoDirectServerToolName
} from './pelago-direct-server-tool-defs'

export const HANDWRITTEN_VAULT_TOOL_NAMES = ['vault_list_credentials'] as const

type OwnVaultToolName = CardToolNameInGroup<'vault'> | (typeof HANDWRITTEN_VAULT_TOOL_NAMES)[number]

const OWN_VAULT_TOOL_NAMES = mergeOrderedNames<OwnVaultToolName>({
  tableName: 'PELAGO_DIRECT_VAULT_TOOL_NAMES',
  generated: cardToolNamesForGroup('vault'),
  handwritten: HANDWRITTEN_VAULT_TOOL_NAMES
})

export type PelagoDirectVaultToolName = OwnVaultToolName | PelagoDirectServerToolName

export const PELAGO_DIRECT_VAULT_TOOL_NAMES = [
  ...OWN_VAULT_TOOL_NAMES,
  ...PELAGO_DIRECT_SERVER_TOOL_NAMES
] as const

const PELAGO_DIRECT_VAULT_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_VAULT_TOOL_NAMES)

export function isPelagoDirectVaultToolName(name: string): name is PelagoDirectVaultToolName {
  return PELAGO_DIRECT_VAULT_TOOL_SET.has(name)
}

export function isPelagoDirectVaultProxyToolName(name: string): boolean {
  return name === 'vault_http_request'
}

export const HANDWRITTEN_VAULT_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'vault_list_credentials',
    description:
      'List the services your owner saved with a key and the servers you may work on (kind "server"), each with how to use it (howToUse), the address to call (callMethod, callAddress), what runs without asking, and whether it works right now (state; problem says why not); your tool servers stand in toolServers. A service is called with vault_http_request, a server is used with server_run and server_copy. Look here first whenever your owner names a service, also one you know. Holds non-secret metadata for local Credential Archive entries authorized for this employee or department (alias, id, service, login identifier, allowed hosts, auth scheme including Bearer/Header/Dual-Header/OAuth2, GraphQL read-only support, and write permission). Plaintext secrets are NEVER returned.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  }
]

export const PELAGO_DIRECT_VAULT_TOOLS: readonly ModelFabricIrTool[] = [
  ...mergeOrderedItems({
    tableName: 'PELAGO_DIRECT_VAULT_TOOLS',
    generated: cardIrToolsForGroup('vault'),
    handwritten: HANDWRITTEN_VAULT_TOOLS,
    getKey: (tool) => tool.name
  }),
  ...PELAGO_DIRECT_SERVER_TOOLS
]
