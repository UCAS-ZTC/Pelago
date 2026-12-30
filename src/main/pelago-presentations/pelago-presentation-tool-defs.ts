// Flat 4-dialect JSON Schema definitions for Pelago Direct presentation tools (`generate_presentation`, `verify_presentation`).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_PRESENTATION_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'generate_presentation',
    description:
      'Compile an enterprise, source-grounded PowerPoint (.pptx) presentation using the 4-layer Pelago Presentations pipeline (Design Contract -> 0-Token Preflight & Numeric Grounding Linter -> Pure-Node OOXML Compiler -> Vision-LLM Pixel-Level QA >=85 with bounded auto-repair). Every non-cover slide should include citations referencing verified artifacts or source files.',
    inputSchema: {
      type: 'object',
      properties: {
        output_path: {
          type: 'string',
          description:
            'Workspace-relative or authorized Shared Deliverable .pptx path (e.g. "deliverables/q3-review.pptx").'
        },
        spec: {
          type: 'object',
          description:
            'Structured Layer 1 presentation deck specification: { title, subtitle?, themeId ("nebula-aura-light"|"nebula-aura-dark"|"corporate-clean"), aspectRatio?, design?, slides: [{ id, layout ("cover"|"agenda"|"kpi-grid"|"two-column"|"chart"|"table"|"timeline"|"quote"|"summary"), title, subtitle?, bullets?, leftColumn?, rightColumn?, kpis?, chart?, table?, timeline?, quote?, media? (a picture, on layouts "summary" and "two-column" without rightColumn: { kind ("png" for a PNG or JPG file | "svg"), path or svg, altText, caption? }), speakerNotes?, citations: [{ claimText, sourceLabel, artifactId?, spanId?, lineStart?, lineEnd? }] }] }.'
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
    }
  },
  {
    name: 'verify_presentation',
    description:
      'Inspect and verify an existing .pptx presentation inside the workspace: validates OOXML ZIP/XML integrity, extracts slides & Source Grounding Trail speaker notes, checks numeric/citation grounding against VerifiedArtifacts or source files, and optionally runs Vision-LLM pixel-level QA (>=85 gate).',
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
    }
  }
]
