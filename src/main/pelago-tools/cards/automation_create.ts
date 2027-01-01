import { AUTOMATION_CREATE_SHARED_CARD } from '../../../shared/pelago-tools/cards/automation_create'
import type { PelagoToolCard } from '../tool-card-types'
import { AUTOMATION_LIMIT_REASON_DESCRIPTION } from './shared-snippets'

export const AUTOMATION_CREATE_CARD = {
  ...AUTOMATION_CREATE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Create one of your own scheduled tasks or reminders. For the same task at multiple times, pass `times` or `triggers` on ONE task instead of creating multiple copies. Pass `trial: true` to save paused and run one real trial first before enabling.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short plain-language task name.' },
        prompt: {
          type: 'string',
          description: 'Instructions to execute each time the task runs.'
        },
        trigger: {
          type: 'string',
          description:
            'Schedule preset (`daily`, `weekdays`, `weekly`, `hourly`), 5-field cron, or RRULE.'
        },
        triggers: {
          type: 'array',
          description:
            '1 to 24 schedule rules on this single task (presets, 5-field crons, or RRULEs).',
          items: { type: 'string' }
        },
        times: {
          type: 'array',
          description:
            '1 to 24 HH:MM times (24-hour clock) combined with `trigger` preset (e.g. `["09:30", "12:00", "18:45"]`).',
          items: { type: 'string' }
        },
        day: {
          type: 'integer',
          description:
            'Day of week for `weekly` preset (0 = Sunday .. 6 = Saturday, default 1 = Monday).'
        },
        timezone: { type: 'string', description: 'Optional IANA timezone (e.g. Asia/Shanghai).' },
        once: {
          type: 'boolean',
          description: 'Set true for a one-time reminder (pair with `in` or `by`).'
        },
        in: {
          type: 'string',
          description: 'Relative delay for `once: true` (e.g. `10m`, `2h`, `1h30m`).'
        },
        by: { type: 'string', description: 'ISO timestamp deadline for `once: true`.' },
        trial: {
          type: 'boolean',
          description:
            'When true, save paused and run one real trial immediately so the owner can review the result before enabling.'
        },
        runs_in: {
          type: 'string',
          enum: ['new', 'chat'],
          description: 'Where each run executes (`new` fresh conversation, or `chat` Home Chat).'
        },
        results_to: {
          type: 'string',
          enum: ['chat', 'none'],
          description: 'Where results are posted (`chat` default, or `none`).'
        },
        max_run_cost_usd: { type: 'number', description: 'Optional per-run cost cap in USD.' },
        max_daily_cost_usd: { type: 'number', description: 'Optional daily cost cap in USD.' },
        max_run_duration_minutes: {
          type: 'integer',
          description: 'Optional per-run time cap in minutes.'
        },
        prevent_overlap: {
          type: 'boolean',
          description: 'Prevent overlapping scheduled runs (default true).'
        },
        reason: { type: 'string', description: AUTOMATION_LIMIT_REASON_DESCRIPTION }
      },
      required: ['name', 'prompt']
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
    en: 'Create a scheduled task',
    zh: '\u65b0\u5efa\u5b9a\u65f6\u4efb\u52a1',
    'zh-Hant': '\u5efa\u7acb\u5b9a\u6642\u4efb\u52d9'
  }
} satisfies PelagoToolCard
