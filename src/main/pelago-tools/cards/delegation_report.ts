import { DELEGATION_REPORT_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_report'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_REPORT_CARD = {
  ...DELEGATION_REPORT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Submit your completed deliverable report upward for an assigned delegation. Found a mistake after handing in? Report again, complete with all files, before it is accepted: the new report replaces the earlier one.',
    compactDescription: 'Submit your task progress or final deliverable summary to your manager.',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: {
          type: 'string',
          description:
            'Optional (`D-...`); defaults to your active task.'
        },
        summary: {
          type: 'string',
          description: 'Concise, clear deliverable summary (multiline & quotes supported).'
        },
        deliverable_paths: {
          type: 'array',
          description:
            'Optional absolute paths of the files you hand in.',
          items: { type: 'string' }
        },
        checks: {
          type: 'array',
          description:
            'Optional: checks you ran, with their outcome (one sentence each, max 12).',
          items: { type: 'string' }
        },
        artifact_ids: {
          type: 'array',
          description:
            'Optional VerifiedArtifact IDs (`art_...`) produced by `extract_grounded` or received from subordinates.',
          items: { type: 'string' }
        },
        correction_note: {
          type: 'string',
          description:
            'What changed in a corrected report; or why work that was sent back is right as it is.'
        }
      },
      required: ['summary']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolReport' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Report on a task',
    zh: '\u6c47\u62a5\u4efb\u52a1',
    'zh-Hant': '\u56de\u5831\u4efb\u52d9'
  }
} satisfies PelagoToolCard
