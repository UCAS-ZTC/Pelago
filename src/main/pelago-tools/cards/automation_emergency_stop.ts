import { EMERGENCY_STOP_RESUME_MODES } from '../../../shared/automations/automation-emergency-stop'
import { AUTOMATION_EMERGENCY_STOP_SHARED_CARD } from '../../../shared/pelago-tools/cards/automation_emergency_stop'
import type { PelagoToolCard } from '../tool-card-types'

export const AUTOMATION_EMERGENCY_STOP_CARD = {
  ...AUTOMATION_EMERGENCY_STOP_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Check status of, stop, or resume all automatic runs (scheduled tasks, event triggers, scheduled/event workflows, scheduled briefings). Only the Chief of Staff can stop (and resume only when the owner asks directly in chat); other employees must ask the Chief of Staff.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'stop', 'resume'],
          description:
            '`status` checks current state, `stop` stops all automatic runs, `resume` resumes them.'
        },
        stop_running: {
          type: 'boolean',
          description:
            'When `action` is `stop`, whether to also stop currently running automatic work (default true).'
        },
        resume_held_mode: {
          type: 'string',
          enum: [...EMERGENCY_STOP_RESUME_MODES],
          description:
            'When `action` is `resume` and events/one-shot reminders were held: `sequential` runs them one by one, `discard` skips them.'
        },
        reason: {
          type: 'string',
          description: 'Short plain-language reason recorded in the audit log.'
        }
      },
      required: ['action']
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
    en: 'Stop or resume automatic runs',
    zh: '\u505c\u4e0b\u6216\u6062\u590d\u81ea\u52a8\u8fd0\u884c',
    'zh-Hant': '\u505c\u6b62\u6216\u6062\u5fa9\u81ea\u52d5\u57f7\u884c'
  }
} satisfies PelagoToolCard
