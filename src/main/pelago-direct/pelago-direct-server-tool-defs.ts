// The two tools an employee works on a saved server with.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const SERVER_RUN_DEFAULT_SECONDS = 120
export const SERVER_RUN_MAX_SECONDS = 600

export const PELAGO_DIRECT_SERVER_TOOL_NAMES = ['server_run', 'server_copy'] as const
export type PelagoDirectServerToolName = (typeof PELAGO_DIRECT_SERVER_TOOL_NAMES)[number]

export function isServerToolName(name: string): name is PelagoDirectServerToolName {
  return name === 'server_run' || name === 'server_copy'
}

const SERVER = {
  type: 'string',
  description: 'Name, alias or id of the server from vault_list_credentials.'
}

export const PELAGO_DIRECT_SERVER_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'server_run',
    description:
      'Run one command on a server your owner saved, over SSH. Pelago signs in itself; you never see or need the password. Each call starts a new shell. Returns exit code, output and errors. For work longer than timeout_seconds start it in the background (nohup ... > job.log 2>&1 &) and look at its log later.',
    inputSchema: {
      type: 'object',
      properties: {
        server: SERVER,
        command: { type: 'string', description: 'Shell command, as typed on that server.' },
        folder: { type: 'string', description: 'Optional folder on the server to run it in.' },
        timeout_seconds: {
          type: 'integer',
          description: `The command is ended after this time (default ${SERVER_RUN_DEFAULT_SECONDS}, at most ${SERVER_RUN_MAX_SECONDS}).`
        },
        input: {
          type: 'string',
          description: 'Optional text the command reads as its input, such as the content for "cat > file".'
        }
      },
      required: ['server', 'command']
    }
  },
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
