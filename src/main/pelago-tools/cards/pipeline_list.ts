import { PIPELINE_LIST_SHARED_CARD } from '../../../shared/pelago-tools/cards/pipeline_list'
import type { PelagoToolCard } from '../tool-card-types'

export const PIPELINE_LIST_CARD = {
  ...PIPELINE_LIST_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'List the workflows you can start, or, with `tools_of`, the tools the owner added that this colleague can use (servers with their operations, and skills). Look there before a plan names one.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        enabled_only: {
          type: 'boolean',
          description: 'Return only enabled workflows (default true).'
        },
        tools_of: { type: 'string', description: 'An employee name, yours included.' }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'pipelines' as const,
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
  delegationActivity: { kind: 'simple' as const, copyKey: 'toolWorkflow' as const },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
