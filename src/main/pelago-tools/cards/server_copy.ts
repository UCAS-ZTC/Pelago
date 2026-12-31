import { SERVER_COPY_SHARED_CARD } from '../../../shared/pelago-tools/cards/server_copy'
import type { PelagoToolCard } from '../tool-card-types'
import { SERVER_NAME_FIELD_DESCRIPTION } from './shared-snippets'

export const SERVER_COPY_CARD = {
  ...SERVER_COPY_SHARED_CARD,
  group: 'server' as const,
  model: {
    description:
      'Copy one file (at most 100 MB) between your folders and a server your owner saved. Scripts and source code can go to the server; several files go as one .zip.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        server: {
          type: 'string',
          description: SERVER_NAME_FIELD_DESCRIPTION
        },
        direction: { type: 'string', enum: ['to_server', 'from_server'] },
        from: { type: 'string', description: 'The file to copy: yours, or the one on the server.' },
        to: {
          type: 'string',
          description:
            'Where to: on the server (a file there is replaced), or a new file in your folders.'
        }
      },
      required: ['server', 'direction', 'from', 'to']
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
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
