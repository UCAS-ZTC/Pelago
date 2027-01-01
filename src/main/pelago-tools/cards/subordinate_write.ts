import { SUBORDINATE_WRITE_SHARED_CARD } from '../../../shared/pelago-tools/cards/subordinate_write'
import type { PelagoToolCard } from '../tool-card-types'
import { SUBORDINATE_BOT_FIELD_DESCRIPTION } from './shared-snippets'

export const SUBORDINATE_WRITE_CARD = {
  ...SUBORDINATE_WRITE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Update a subordinate SOUL.md, one-line roster description, private MEMORY.md/topic, or private SKILL.md. For the Chief of Staff on a direct owner chat turn without external reads (in balanced or autonomous mode), `soul` and `description` apply directly with 1-click audit rollback; otherwise (scheduled/delegated/after external reads, Team Leads, approval mode, or `private_memory`/`private_skill`) the version is staged for founder approval. Supports dry_run preview.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description: SUBORDINATE_BOT_FIELD_DESCRIPTION
        },
        target: {
          type: 'string',
          enum: ['soul', 'description', 'private_memory', 'private_skill'],
          description: 'Target subordinate artifact to stage.'
        },
        mode: {
          type: 'string',
          enum: ['replace', 'append'],
          description:
            'Write mode (`replace` default; `append` supported for soul and private_memory).'
        },
        content: {
          type: 'string',
          description: 'Full replacement text or appended content (DLP-checked; secrets rejected).'
        },
        topic: {
          type: 'string',
          description: 'Optional slug for memory/<topic>.md when target is private_memory.'
        },
        skill: {
          type: 'string',
          description: 'Required slug for skills/<skill>/SKILL.md when target is private_skill.'
        },
        reason: {
          type: 'string',
          description: 'Short rationale shown to the founder in the approval queue.'
        },
        dry_run: {
          type: 'boolean',
          description:
            'Preview exact diff and predicted governance effect without queueing a proposal.'
        },
        expected_base_sha256: {
          type: 'string',
          description: 'Optional CAS baseSha256 from subordinate_inspect to prevent stale overwrites.'
        }
      },
      required: ['bot', 'target', 'content']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: true,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
