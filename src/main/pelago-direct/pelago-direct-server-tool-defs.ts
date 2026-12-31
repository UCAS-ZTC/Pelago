// The two tools an employee works on a saved server with.
import { mergeOrderedItems, mergeOrderedNames } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  cardIrToolsForGroup,
  cardToolNamesForGroup,
  type CardToolNameInGroup
} from '../pelago-tools'
export { SERVER_RUN_DEFAULT_SECONDS, SERVER_RUN_MAX_SECONDS } from '../pelago-tools/cards/server_run'

export const HANDWRITTEN_SERVER_TOOL_NAMES = ['server_copy'] as const

export type PelagoDirectServerToolName =
  | CardToolNameInGroup<'server'>
  | (typeof HANDWRITTEN_SERVER_TOOL_NAMES)[number]

export const PELAGO_DIRECT_SERVER_TOOL_NAMES = mergeOrderedNames<PelagoDirectServerToolName>({
  tableName: 'PELAGO_DIRECT_SERVER_TOOL_NAMES',
  generated: cardToolNamesForGroup('server'),
  handwritten: HANDWRITTEN_SERVER_TOOL_NAMES,
  insertBefore: { server_run: 'server_copy' }
})

const PELAGO_DIRECT_SERVER_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_SERVER_TOOL_NAMES)

export function isServerToolName(name: string): name is PelagoDirectServerToolName {
  return PELAGO_DIRECT_SERVER_TOOL_SET.has(name)
}

const SERVER = {
  type: 'string',
  description: 'Name, alias or id of the server from vault_list_credentials.'
}

export const HANDWRITTEN_SERVER_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'server_copy',
    description:
      'Copy one file (at most 100 MB) between your folders and a server your owner saved. Scripts and source code can go to the server; several files go as one .zip.',
    inputSchema: {
      type: 'object',
      properties: {
        server: SERVER,
        direction: { type: 'string', enum: ['to_server', 'from_server'] },
        from: { type: 'string', description: 'The file to copy: yours, or the one on the server.' },
        to: {
          type: 'string',
          description: 'Where to: on the server (a file there is replaced), or a new file in your folders.'
        }
      },
      required: ['server', 'direction', 'from', 'to']
    }
  }
]

export const PELAGO_DIRECT_SERVER_TOOLS: readonly ModelFabricIrTool[] = mergeOrderedItems({
  tableName: 'PELAGO_DIRECT_SERVER_TOOLS',
  generated: cardIrToolsForGroup('server'),
  handwritten: HANDWRITTEN_SERVER_TOOLS,
  getKey: (tool) => tool.name,
  insertBefore: { server_run: 'server_copy' }
})
