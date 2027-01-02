import { DELEGATION_DISPATCH_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_dispatch'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoToolCard } from '../tool-card-types'

const ROUTABLE_TIER_ENUM: PelagoRoutableTier[] = ['economy', 'balanced', 'frontier']

export const DELEGATION_DISPATCH_CARD = {
  ...DELEGATION_DISPATCH_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Hand work to a subordinate or department (`dept:<Name>`). The order you work from goes along word for word, with its files. Pelago wakes you when it is done or stuck.',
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
            'What to achieve and why, with what you found out, decided or are unsure of. Name their part of the order, do not write its requirements again: what you retell changes. How to do it is theirs to judge.'
        },
        acceptance_criteria: {
          type: 'string',
          description: 'Optional: what must be true when the task is done.'
        },
        batch_id: {
          type: 'string',
          description: 'Optional: one name for all tasks of a batch.'
        },
        expected_count: {
          type: 'integer',
          description: 'How many tasks the batch has.'
        },
        parent_delegation_id: {
          type: 'string',
          description: 'Optional: the larger task (`D-...`) this is a part of.'
        },
        after: {
          type: 'array',
          description:
            'Tasks you handed out that this one builds on (`D-...` or the exact title). It begins by itself with their result and files: hand out the whole chain at once.',
          items: { type: 'string' }
        },
        notify_policy: {
          type: 'string',
          enum: ['each', 'batch_all', 'fail_fast_cancel'],
          description:
            'When to wake you: `each`, `batch_all` (each arrival, then Batch Complete) or `fail_fast_cancel`.'
        },
        shared_files: {
          type: 'array',
          description:
            'Optional readable file paths (up to 5, <= 20 MB each), copied to the assignee.',
          items: { type: 'string' }
        },
        tier: {
          type: 'string',
          enum: [...ROUTABLE_TIER_ENUM],
          description:
            'Optional: the tier for their sub-agents. They themselves work on their own model.'
        },
        task_kind: {
          type: 'string',
          enum: ['delegation_code', 'delegation_general'],
          description:
            'Optional: `delegation_code` for coding or debugging, else `delegation_general`.'
        },
        specialty: {
          type: 'string',
          description: 'Optional: the specialty for their sub-agents.'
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
    zh: '\u5206\u914d\u4efb\u52a1',
    'zh-Hant': '\u5206\u914d\u4efb\u52d9'
  }
} satisfies PelagoToolCard
