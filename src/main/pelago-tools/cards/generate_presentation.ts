import { PRESENTATION_SPEC_GUIDE } from '../../../shared/pelago-presentations/pelago-presentation-spec-guide'
import { GENERATE_PRESENTATION_SHARED_CARD } from '../../../shared/pelago-tools/cards/generate_presentation'
import type { PelagoToolCard } from '../tool-card-types'
import { PRESENTATION_KEYWORDS } from './shared-snippets'

export const GENERATE_PRESENTATION_CARD = {
  ...GENERATE_PRESENTATION_SHARED_CARD,
  group: 'presentation' as const,
  model: {
    description:
      'Compile an enterprise, source-grounded PowerPoint (.pptx) presentation using the 4-layer Pelago Presentations pipeline (Design Contract -> 0-Token Preflight & Numeric Grounding Linter -> Pure-Node OOXML Compiler -> Vision-LLM Pixel-Level QA >=85 with bounded auto-repair). Facts that are not in the owner\'s order need citations of the document or page they come from.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        output_path: {
          type: 'string',
          description:
            'Workspace-relative, authorized Shared Deliverable, or owner-named folder .pptx path (e.g. "deliverables/q3-review.pptx").'
        },
        spec: {
          type: 'object',
          description: `The deck: ${PRESENTATION_SPEC_GUIDE}`
        },
        artifact_ids: {
          type: 'array',
          description:
            'Optional VerifiedArtifact IDs (`art_...`) used for 0-token numeric & citation grounding verification before compilation.',
          items: { type: 'string' }
        },
        source_files: {
          type: 'array',
          description:
            'Optional workspace-relative source document paths to cross-check slide numbers and citations against.',
          items: { type: 'string' }
        },
        strict_grounding: {
          type: 'boolean',
          description:
            'Block compilation on ungrounded numbers or missing citations when artifacts/sources are supplied (default true).'
        },
        run_visual_qa: {
          type: 'boolean',
          description:
            'Run LibreOffice headless rendering + Vision-LLM 6-slide overlapping pixel QA (>=85 hard gate, bounded auto-repair; degrades cleanly if LibreOffice or a vision model is unavailable). Default true.'
        },
        max_repair_passes: {
          type: 'integer',
          description: 'Maximum bounded Vision-LLM auto-repair passes (0..3, default 2).'
        }
      },
      required: ['output_path', 'spec']
    },
    searchKeywords: PRESENTATION_KEYWORDS
  },
  descriptor: {
    accessKind: 'edit' as const,
    compactCategory: 'files_extra' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: { kind: 'json_object_or_wrap' as const, field: 'spec', mergeIfFieldPresent: true },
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
