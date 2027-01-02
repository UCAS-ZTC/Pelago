import { SERVER_RUN_SHARED_CARD } from '../../../shared/pelago-tools/cards/server_run'
import type { PelagoToolCard } from '../tool-card-types'
import { SERVER_NAME_FIELD_DESCRIPTION } from './shared-snippets'

export const SERVER_RUN_DEFAULT_SECONDS = 120
export const SERVER_RUN_MAX_SECONDS = 600

export const SERVER_RUN_CARD = {
  ...SERVER_RUN_SHARED_CARD,
  group: 'server' as const,
  model: {
    description:
      'Run one command on a server your owner saved, over SSH. Pelago signs in itself; you never see or need the password. Each call starts a new shell. Returns exit code, output and errors. For work longer than timeout_seconds start it in the background (nohup ... > job.log 2>&1 &) and look at its log later.',
    compactDescription:
      'Run one command on a server your owner saved (`server`: its name from vault_list_credentials), over SSH. Pelago signs in itself. Each call starts a new shell. For work longer than timeout_seconds (at most 600) start it in the background (nohup ... > job.log 2>&1 &) and look at its log later.',
    inputSchema: {
      type: 'object',
      properties: {
        server: {
          type: 'string',
          description: SERVER_NAME_FIELD_DESCRIPTION
        },
        command: { type: 'string', description: 'Shell command, as typed on that server.' },
        folder: { type: 'string', description: 'Optional folder on the server to run it in.' },
        timeout_seconds: {
          type: 'integer',
          description: `The command is ended after this time (default ${SERVER_RUN_DEFAULT_SECONDS}, at most ${SERVER_RUN_MAX_SECONDS}).`
        },
        input: {
          type: 'string',
          description:
            'Optional text the command reads as its input, such as the content for "cat > file".'
        }
      },
      required: ['server', 'command']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'vault' as const,
    compactCategory: 'vault' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: true
  },
  cliTier: 'host' as const,
  fromFile: { kind: 'json_object' as const },
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolServer' as const
  },
  backgroundPromotion: {
    promotable: true,
    labelMode: 'command' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
