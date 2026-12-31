import { CODE_BRANCH_INSPECT_SHARED_CARD } from '../../../shared/pelago-tools/cards/code_branch_inspect'
import type { PelagoToolCard } from '../tool-card-types'

export const CODE_BRANCH_INSPECT_CARD = {
  ...CODE_BRANCH_INSPECT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Inspect an isolated code branch or worker dispatch (status, branch name, base ref, changed files, added/removed lines, verification check results, and optional bounded unified diff preview).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        worktree_id: {
          type: 'string',
          description:
            'Optional worktree ID to inspect; omit to inspect the latest isolated branch started by your session.'
        },
        dispatch_id: {
          type: 'string',
          description: 'Optional worker dispatch ID returned by `code_task_start`.'
        },
        include_diff_preview: {
          type: 'boolean',
          description: 'Include a bounded, secret-scrubbed unified diff preview (default false).'
        },
        max_diff_chars: {
          type: 'integer',
          description:
            'Maximum characters for the unified diff preview when enabled (default 6000, max 16000).'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'dev_code' as const,
    untrustedOutput: false,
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
  toolWordsTranslations: {
    en: 'Look at the changes on a branch',
    zh: '\u67e5\u770b\u5206\u652f\u4e0a\u7684\u6539\u52a8',
    'zh-Hant': '\u67e5\u770b\u5206\u652f\u4e0a\u7684\u6539\u52d5'
  }
} satisfies PelagoToolCard
