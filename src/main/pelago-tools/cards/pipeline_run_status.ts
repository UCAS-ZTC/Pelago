import { PIPELINE_RUN_STATUS_SHARED_CARD } from '../../../shared/pelago-tools/cards/pipeline_run_status'
import type { PelagoToolCard } from '../tool-card-types'

export const PIPELINE_RUN_STATUS_CARD = {
  ...PIPELINE_RUN_STATUS_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Look at one workflow run (`run_id`), with its result once it has finished, or at the recent runs you started. To tell the owner how a run went, wait for it with `wait_seconds` instead of looking again and again.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        run_id: { type: 'string', description: 'Specific pipeline run ID to inspect.' },
        wait_seconds: {
          type: 'integer',
          description:
            'With run_id: wait up to this long (max 120) for the run to finish or to need somebody.'
        },
        pipeline_id: {
          type: 'string',
          description: 'Optional filter by pipeline ID when listing runs.'
        },
        limit: { type: 'integer', description: 'Maximum runs to list (default 10, max 25).' }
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
