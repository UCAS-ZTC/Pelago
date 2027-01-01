import { CODE_TASK_START_SHARED_CARD } from '../../../shared/pelago-tools/cards/code_task_start'
import type { PelagoToolCard } from '../tool-card-types'

export const CODE_TASK_START_CARD = {
  ...CODE_TASK_START_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Launch an isolated Git worktree coding worker (`pelago-direct`) on a new child branch of a registered Git repository. Fully supports multi-line Chinese/Unicode specifications without shell escaping. After calling this tool, end your turn; Pelago automatically wakes you when the isolated worker finishes and attaches its branch, diff stats, and check results.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        repo: {
          type: 'string',
          description:
            'Registered Git repository name, ID, or path (discover via `workspace_list` first).'
        },
        spec: {
          type: 'string',
          description:
            'Full multi-line coding specification, acceptance criteria, and test/build verification commands for the isolated worker.'
        },
        title: {
          type: 'string',
          description:
            'Optional concise task title shown on the isolated worktree and supervision card (<= 120 chars).'
        },
        base_branch: {
          type: 'string',
          description:
            'Optional base branch/ref to branch from (defaults to the repository default branch).'
        },
        branch_name: {
          type: 'string',
          description: 'Optional short worktree/branch name hint.'
        }
      },
      required: ['repo', 'spec']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'dev_code' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: true,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Start a separate coding task',
    zh: '\u542f\u52a8\u72ec\u7acb\u7684\u7f16\u7a0b\u4efb\u52a1',
    'zh-Hant': '\u555f\u52d5\u7368\u7acb\u7684\u7a0b\u5f0f\u4efb\u52d9'
  }
} satisfies PelagoToolCard
