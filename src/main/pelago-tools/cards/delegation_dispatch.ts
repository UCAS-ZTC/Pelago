import { DELEGATION_DISPATCH_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_dispatch'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoToolCard } from '../tool-card-types'

const ROUTABLE_TIER_ENUM: PelagoRoutableTier[] = ['economy', 'balanced', 'frontier']

export const DELEGATION_DISPATCH_CARD = {
  ...DELEGATION_DISPATCH_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Dispatch a supervised directive downward to a subordinate or department (`dept:<Name>`). The order you work from goes along word for word, with its files. Pelago automatically tracks progress and wakes you upon completion, failure, or stall.',
    // Says what the property descriptions say that the short form leaves out.
    compactDescription:
      'Hand work to an employee below you or `dept:<Name>`. The order you work from goes along word for word, with its files; do not write its requirements again, what you retell changes. `body`: what to achieve and why, with what you found out, decided or are unsure of; how to do it is theirs to judge. `after`: tasks (id or title) this one builds on; it begins by itself with their result and files, so hand out the whole chain at once. Parts of one matter: same `batch_id`, `expected_count`, `notify_policy: "batch_all"`. Pelago wakes you when it is done or stuck. Something changes while they are at work: `delegation_progress` (`delegation_id`, `note`, `tells_everyone: true`) reaches them all at once.',
    inputSchema: {
      type: 'object',
      properties: {
        to_bot: {
          type: 'string',
          description: 'Subordinate bot name/ID, or `dept:<DepartmentName>`.'
        },
        title: { type: 'string', description: 'Short directive title (<= 120 chars).' },
        body: {
          type: 'string',
          description:
            'What you want this employee to achieve and why, with what you found out, decided or are unsure of. Name their part of the order, do not write its requirements again: what you retell changes. How to do it is theirs to judge. They know who they are, their rules and how to report. As long or short as the matter needs.'
        },
        acceptance_criteria: {
          type: 'string',
          description: 'Optional objective criteria defining when this task is complete.'
        },
        batch_id: {
          type: 'string',
          description: 'Optional batch identifier shared across parallel fan-out tasks.'
        },
        expected_count: {
          type: 'integer',
          description: 'Total tasks in this parallel batch (used with batch_id).'
        },
        parent_delegation_id: {
          type: 'string',
          description: 'Optional parent delegation ID (`D-...`) when breaking down a larger directive.'
        },
        after: {
          type: 'array',
          description:
            'Tasks you handed out that this one builds on (`D-...` or the exact title). It begins by itself when they are handed in, and their result and files go straight to this employee: hand out the whole chain at once, nobody has to pass anything on.',
          items: { type: 'string' }
        },
        notify_policy: {
          type: 'string',
          enum: ['each', 'batch_all', 'fail_fast_cancel'],
          description:
            'When to wake you: `each`, `batch_all` (interim review as each arrives plus Batch Complete), or `fail_fast_cancel`.'
        },
        shared_files: {
          type: 'array',
          description:
            'Optional readable file paths (up to 5, <= 20 MB each) copied to the assignee under received/<delegationId>/ to share one gathered dataset across tasks.',
          items: { type: 'string' }
        },
        tier: {
          type: 'string',
          enum: [...ROUTABLE_TIER_ENUM],
          description:
            'Optional: the tier that suits the sub-agents of the subordinate. The subordinate itself works on its own model.'
        },
        task_kind: {
          type: 'string',
          enum: ['delegation_code', 'delegation_general'],
          description:
            'Optional routing task kind (`delegation_code` for coding/debugging, `delegation_general` for non-code tasks).'
        },
        specialty: {
          type: 'string',
          description: 'Optional: the specialty that suits the sub-agents of the subordinate.'
        },
        timeout_minutes: { type: 'integer', description: 'Optional stall timeout in minutes.' }
      },
      required: ['to_bot', 'title', 'body']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    // Whoever has people below them needs it in most tasks; looking for it first cost a step each time.
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: true,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolDispatch' as const
  },
  backgroundPromotion: {
    promotable: true,
    labelMode: 'delegation_dispatch' as const
  },
  toolWordsTranslations: {
    en: 'Assign a task',
    zh: '\u6d3e\u4efb\u52a1',
    'zh-Hant': '\u6d3e\u4efb\u52d9'
  }
} satisfies PelagoToolCard
