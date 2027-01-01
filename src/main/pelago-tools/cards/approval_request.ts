import { APPROVAL_REQUEST_SHARED_CARD } from '../../../shared/pelago-tools/cards/approval_request'
import type { PelagoToolCard } from '../tool-card-types'

export const APPROVAL_REQUEST_CARD = {
  ...APPROVAL_REQUEST_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Ask your manager (or the owner) for a one-task exception: either to skip a blocking workflow/grounding/review step (`skip-step`) or to use an outside tool/service/server blocked by your permissions (`use-tool`). Never use this for hard safety boundaries (reading secrets, bypassing DLP/sandbox, changing governance mode, or non-owner triggers).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['skip-step', 'use-tool'],
          description:
            '`skip-step` asks to skip a blocking step/gate on this task; `use-tool` asks to use a blocked tool, saved service, server, MCP server, or partner team for this task.'
        },
        what: {
          type: 'string',
          description: 'Exact name or ID of the blocking step/gate or blocked tool/service/server.'
        },
        why: {
          type: 'string',
          description: 'Brief explanation of why this task needs the exception.'
        }
      },
      required: ['kind', 'what', 'why']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    // Core: an employee who cannot see it writes the request into the answer as text, and nobody is asked.
    accessKind: 'collab' as const,
    compactCategory: 'core' as const,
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
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
