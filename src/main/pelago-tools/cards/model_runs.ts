import { MODEL_RUNS_SHARED_CARD } from '../../../shared/pelago-tools/cards/model_runs'
import type { PelagoToolCard } from '../tool-card-types'

export const MODEL_RUNS_CARD = {
  ...MODEL_RUNS_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'List your own model subtasks (running, completed, failed, canceled) or inspect one subtask by id to check progress and read its full result.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Optional subtask id (e.g. msub_...) or child session id to inspect in detail.'
        },
        status: {
          type: 'string',
          enum: ['running', 'completed', 'failed', 'timeout', 'canceled'],
          description: 'Optional status filter when listing subtasks.'
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of recent subtasks to return (1-50, default 20).'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: true,
    managerOnly: false,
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
