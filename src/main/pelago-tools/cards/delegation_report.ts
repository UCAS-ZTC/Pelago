import { DELEGATION_REPORT_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_report'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_REPORT_CARD = {
  ...DELEGATION_REPORT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Submit your completed deliverable report upward for an assigned delegation. Prefer this native tool over shell commands. Found a mistake after handing in? Report again, complete with all files, before it is accepted: the new report replaces the earlier one.',
    compactDescription: 'Submit your task progress or final deliverable summary to your manager.',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: {
          type: 'string',
          description:
            'Optional delegation ID (`D-...`); defaults to the active delegation bound to this session.'
        },
        summary: {
          type: 'string',
          description: 'Concise, clear deliverable summary (multiline & quotes supported).'
        },
        deliverable_paths: {
          type: 'array',
          description:
            'Optional absolute paths of deliverable files written into your workspace or Shared Deliverable Workspaces.',
          items: { type: 'string' }
        },
        checks: {
          type: 'array',
          description:
            'Optional list of checks you ran and their outcomes (one sentence each, max 12).',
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
            'Only when you correct a report you already handed in: one short line on what changed.'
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
