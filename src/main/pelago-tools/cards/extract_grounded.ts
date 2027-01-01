import { EXTRACT_GROUNDED_SHARED_CARD } from '../../../shared/pelago-tools/cards/extract_grounded'
import type { PelagoToolCard } from '../tool-card-types'

export const EXTRACT_GROUNDED_CARD = {
  ...EXTRACT_GROUNDED_SHARED_CARD,
  group: 'core' as const,
  model: {
    description:
      'Extract or deterministically verify structured facts grounded to exact UTF-16 character offsets and line numbers in a workspace file, inline text, or a saved web_fetch snapshot artifact (via artifact_id), persisting a claim-verified VerifiedArtifact.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        file_path: {
          type: 'string',
          description:
            'Workspace-relative source file path, or absolute path inside an authorized read-only project workspace / attachment.'
        },
        start_page: {
          type: 'integer',
          description:
            'Optional 1-based start page/slide when grounding a specific slice of a long PDF/PPTX file_path.'
        },
        end_page: {
          type: 'integer',
          description:
            'Optional 1-based end page/slide when grounding a specific slice of a long PDF/PPTX file_path.'
        },
        sheet_name: {
          type: 'string',
          description:
            'Optional worksheet name when grounding a specific sheet of an XLSX file_path.'
        },
        text: {
          type: 'string',
          description: 'Inline source text (alternative to file_path and artifact_id).'
        },
        artifact_id: {
          type: 'string',
          description:
            'Artifact ID returned by web_fetch (or an existing authorized artifact) to verify key claims & numbers directly against its archived snapshot (alternative to file_path and text).'
        },
        source_label: { type: 'string', description: 'Optional display label for the source.' },
        title: { type: 'string', description: 'Short artifact title.' },
        instructions: {
          type: 'string',
          description: 'What structured facts to extract from the source.'
        },
        classes: {
          type: 'array',
          description: 'Optional list of target extractionClass names (e.g. ["metric","risk"]).',
          items: { type: 'string' }
        },
        claims: {
          type: 'array',
          description:
            'Optional pre-extracted claims for 0-token deterministic alignment (skips extra LLM call).',
          items: {
            type: 'object',
            properties: {
              extractionClass: { type: 'string' },
              extractionText: { type: 'string' }
            },
            required: ['extractionText']
          }
        },
        strict_grounding: {
          type: 'boolean',
          description: 'Drop ungrounded claims instead of annotating them (default false).'
        },
        passes: { type: 'integer', description: 'Extraction passes: 1 (default) or 2.' },
        model_spec: { type: 'string', description: 'Optional providerId@model override.' }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'read_only' as const,
    compactCategory: 'web_research' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: { kind: 'simple' as const, copyKey: 'toolVerifyFacts' as const },
  backgroundPromotion: {
    promotable: true,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
