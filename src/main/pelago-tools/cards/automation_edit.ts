import { AUTOMATION_EDIT_SHARED_CARD } from '../../../shared/pelago-tools/cards/automation_edit'
import type { PelagoToolCard } from '../tool-card-types'
import { AUTOMATION_LIMIT_REASON_DESCRIPTION } from './shared-snippets'

export const AUTOMATION_EDIT_CARD = {
  ...AUTOMATION_EDIT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Edit one of your own scheduled tasks (including updating multiple times via `times` or `triggers`). Pass `trial: true` on an already-running task to trial staged changes while the current schedule keeps running until the owner accepts.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation ID to edit.' },
        name: { type: 'string', description: 'Updated task name.' },
        prompt: { type: 'string', description: 'Updated task prompt.' },
        trigger: { type: 'string', description: 'Updated preset, 5-field cron, or RRULE.' },
        triggers: {
          type: 'array',
          description: 'Updated list of 1 to 24 schedule rules on this task.',
          items: { type: 'string' }
        },
        times: {
          type: 'array',
          description: 'Updated list of 1 to 24 HH:MM times paired with `trigger`.',
          items: { type: 'string' }
        },
        day: { type: 'integer', description: 'Updated weekday (0..6) for `weekly`.' },
        timezone: { type: 'string', description: 'Updated IANA timezone.' },
        enabled: { type: 'boolean', description: 'Enable or pause the task.' },
        trial: {
          type: 'boolean',
          description:
            'When true, trial these changes once without interrupting the live schedule until the owner accepts.'
        },
        max_run_cost_usd: { type: 'number', description: 'Updated per-run cost cap in USD.' },
        max_daily_cost_usd: { type: 'number', description: 'Updated daily cost cap in USD.' },
        max_run_duration_minutes: {
          type: 'integer',
          description: 'Updated per-run time cap in minutes.'
        },
        prevent_overlap: {
          type: 'boolean',
          description: 'Updated overlap prevention setting.'
        },
        reason: { type: 'string', description: AUTOMATION_LIMIT_REASON_DESCRIPTION }
      },
      required: ['id']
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
    en: 'Edit a scheduled task',
    zh: '\u4fee\u6539\u5b9a\u65f6\u4efb\u52a1',
    'zh-Hant': '\u4fee\u6539\u5b9a\u6642\u4efb\u52d9'
  }
} satisfies PelagoToolCard
