import { SUBORDINATE_INSPECT_SHARED_CARD } from '../../../shared/pelago-tools/cards/subordinate_inspect'
import type { PelagoToolCard } from '../tool-card-types'
import { SUBORDINATE_BOT_FIELD_DESCRIPTION } from './shared-snippets'

export const SUBORDINATE_INSPECT_CARD = {
  ...SUBORDINATE_INSPECT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Directly inspect an authorized subordinate employee profile, SOUL.md (with soulSha256), scrubbed private MEMORY.md / topics, and private skills (strictly denied for peers, superiors, or unrelated departments).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description: SUBORDINATE_BOT_FIELD_DESCRIPTION
        },
        include_memory: {
          type: 'boolean',
          description: 'Include scrubbed private MEMORY.md and memory/*.md topic slugs.'
        },
        include_skills: {
          type: 'boolean',
          description: 'Include list of private skills under skills/.'
        },
        skill: {
          type: 'string',
          description: 'Optional private skill slug to read full skills/<slug>/SKILL.md.'
        },
        topic: {
          type: 'string',
          description: 'Optional private memory topic slug to read memory/<slug>.md.'
        }
      },
      required: ['bot']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: true,
    readOnlyCollab: true
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
