import { WORKSPACE_LIST_SHARED_CARD } from '../../../shared/pelago-tools/cards/workspace_list'
import type { PelagoToolCard } from '../tool-card-types'

export const WORKSPACE_LIST_CARD = {
  ...WORKSPACE_LIST_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'List all owner-registered code repositories and local project workspaces available on this host (with repo ID, name, kind, default branch, and active isolated worktrees). Prefer this native tool over shell commands.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['all', 'repo', 'folder'],
          description:
            'Filter by workspace kind: `all` (default), `repo` (Git repositories), or `folder` (local folders).'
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
    en: 'Look at the workspaces',
    zh: '\u67e5\u770b\u5de5\u4f5c\u533a',
    'zh-Hant': '\u67e5\u770b\u5de5\u4f5c\u5340'
  }
} satisfies PelagoToolCard
