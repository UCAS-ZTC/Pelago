import { AUTOMATION_RUN_RESULT_INPUTS } from '../../../shared/automations/history/automation-run-outcome'
import { RUN_RESULT_SHARED_CARD } from '../../../shared/pelago-tools/cards/run_result'
import type { PelagoToolCard } from '../tool-card-types'

export const RUN_RESULT_CARD = {
  ...RUN_RESULT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Report the outcome of the active scheduled or event-triggered automation run before finishing. Only available during a scheduled/event run.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        result: {
          type: 'string',
          enum: [...AUTOMATION_RUN_RESULT_INPUTS],
          description:
            '`done` when you completed the task, `nothing` when there was nothing to do, or `needs-owner` when the owner must take action before this task should run again today.'
        },
        summary: {
          type: 'string',
          description: 'One concise plain-language sentence stating what happened.'
        },
        needs: {
          type: 'string',
          description:
            'When `result` is `needs-owner`, clearly state what the owner needs to do so the task can continue.'
        },
        deliverables: {
          type: 'array',
          description: 'Optional paths of files created or updated during this run.',
          items: { type: 'string' }
        },
        run_id: {
          type: 'string',
          description: 'Optional active automation run ID; defaults to the current session run.'
        }
      },
      required: ['result', 'summary']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'host' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Report scheduled run outcome',
    zh: '\u6c47\u62a5\u5b9a\u65f6\u4efb\u52a1\u7ed3\u679c',
    'zh-Hant': '\u56de\u5831\u5b9a\u6642\u4efb\u52d9\u7d50\u679c'
  }
} satisfies PelagoToolCard
