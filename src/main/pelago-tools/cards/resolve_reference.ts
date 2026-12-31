import { RESOLVE_REFERENCE_SHARED_CARD } from '../../../shared/pelago-tools/cards/resolve_reference'
import type { PelagoToolCard } from '../tool-card-types'

export const RESOLVE_REFERENCE_CARD = {
  ...RESOLVE_REFERENCE_SHARED_CARD,
  group: 'core' as const,
  model: {
    description:
      'Resolve a pelago://<kind>/<id> reference URI. By default (full=false) returns a compact <=600-char pointer card; pass full=true to expand the full permission-checked and DLP-scrubbed body on demand.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        uri: {
          type: 'string',
          description:
            'Canonical pelago://<kind>/<id> URI (kinds: file, bot, chat, sop, approval, task, memory, artifact, cron, worktree, pr, scratch).'
        },
        full: {
          type: 'boolean',
          description:
            'When true, expand the full permission-checked and secret-scrubbed content (default false: compact <=600-char pointer card).'
        }
      },
      required: ['uri']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'strict_read_only' as const,
    compactCategory: 'files_extra' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'with_file' as const,
    copyKey: 'toolReadGeneric' as const,
    fileCopyKey: 'toolReadFile' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
