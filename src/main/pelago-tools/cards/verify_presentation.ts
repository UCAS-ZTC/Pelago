import { VERIFY_PRESENTATION_SHARED_CARD } from '../../../shared/pelago-tools/cards/verify_presentation'
import type { PelagoToolCard } from '../tool-card-types'

export const VERIFY_PRESENTATION_CARD = {
  ...VERIFY_PRESENTATION_SHARED_CARD,
  group: 'presentation' as const,
  model: {
    description:
      'Inspect and verify an existing .pptx presentation inside the workspace: validates OOXML ZIP/XML integrity, extracts slides & Source Grounding Trail speaker notes, checks numeric/citation grounding against VerifiedArtifacts or source files, and optionally runs Vision-LLM pixel-level QA (>=85 gate).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative path (or authorized project/deliverable path) to an existing .pptx file.'
        },
        artifact_ids: {
          type: 'array',
          description: 'Optional VerifiedArtifact IDs (`art_...`) to cross-check slide numbers against.',
          items: { type: 'string' }
        },
        source_files: {
          type: 'array',
          description: 'Optional workspace source files to verify slide numeric claims against.',
          items: { type: 'string' }
        },
        run_visual_qa: {
          type: 'boolean',
          description: 'Run LibreOffice + Vision-LLM pixel-level QA on the rendered slides (default false).'
        }
      },
      required: ['path']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'read_only' as const,
    compactCategory: 'web_research' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolSlides' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
