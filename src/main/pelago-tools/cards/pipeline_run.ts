import { PIPELINE_RUN_SHARED_CARD } from '../../../shared/pelago-tools/cards/pipeline_run'
import type { PelagoToolCard } from '../tool-card-types'

export const PIPELINE_RUN_CARD = {
  ...PIPELINE_RUN_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Start a workflow; pause, resume or cancel a run you started; or pass on what the owner answered to a plan you handed in (`confirm_plan`, `try_plan`, `discard_plan`), only after they answered.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['start', 'pause', 'resume', 'cancel', 'confirm_plan', 'try_plan', 'discard_plan'],
          description: 'Default start.'
        },
        pipeline_id: { type: 'string', description: 'To start it, or for an answer to its plan.' },
        run_id: { type: 'string', description: 'To pause, resume or cancel.' },
        revision: {
          type: 'integer',
          description: 'For an answer: the revision the owner answered.'
        },
        input_json: {
          type: 'string',
          description: 'For start: JSON object with the values the workflow asks for.'
        },
        worktree_id: {
          type: 'string',
          description: 'For start: optional git worktree to work in.'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'pipelines' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: { kind: 'simple' as const, copyKey: 'toolWorkflow' as const },
  backgroundPromotion: {
    promotable: true,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
