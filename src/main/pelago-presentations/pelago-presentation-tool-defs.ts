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
  },
  {
    name: 'edit_presentation',
    description:
      'Edit an existing PowerPoint (.pptx) presentation in place or save as a copy via save_as while preserving untouched slides, masters, themes, animations, transitions, and media byte-for-byte—no Python or shell needed. Validates all changes before writing once. Supports an ordered array of changes: 1) {"slide"?:3, "replace":"old", "with":"new", "all"?:true} (cross-run text replace preserving style across textboxes, tables, grouped shapes, and notes; omit slide to search all slides); 2) {"delete_slide":5}, {"move_slide":5, "to":2}, {"duplicate_slide":2} (inserts copy as slide 3 so later changes can edit it; cleans sections/custom shows/unreferenced parts on delete); 3) {"slide":3, "picture":1|"name", "replace_with":"img.jpg", "fit"?:"crop"|"contain"} (keeps exact position and box size; default "crop" uses proportional center-crop via a:srcRect, "contain" uses proportional letterboxing via a:fillRect) or {"slide":3, "picture":1|"name", "delete":true} (cleans timing spTgt references so PowerPoint stays repair-free); 4) {"slide":3, "set_title":"..."}, {"slide":3, "bullets":["..."]}, {"slide":3, "notes":"..."}; 5) {"slide":3, "table":1, "cell":"B2", "value":"..."}. Read the deck with read_file first to see slide numbers, picture numbers/names, table sizes, and notes.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Existing .pptx file path (workspace-relative or authorized folder).'
        },
        changes: {
          type: 'array',
          description:
            'Ordered list of edit objects applied atomically: replace, delete_slide, move_slide, duplicate_slide, picture (replace_with/delete), set_title, bullets, notes, or table cell edit.',
          items: {
            type: 'object',
            properties: {
              slide: { type: 'integer', description: '1-based slide number (optional for replace).' },
              replace: { type: 'string', description: 'Exact text to find across runs.' },
              with: { type: 'string', description: 'Replacement text.' },
              all: { type: 'boolean', description: 'Replace every match when true.' },
              delete_slide: { type: 'integer', description: '1-based slide number to delete.' },
              move_slide: { type: 'integer', description: '1-based slide number to move.' },
              to: { type: 'integer', description: '1-based destination position for move_slide.' },
              duplicate_slide: {
                type: 'integer',
                description: '1-based slide number to duplicate (inserted right after it).'
              },
              picture: {
                anyOf: [{ type: 'integer' }, { type: 'string' }],
                description: '1-based picture number on the slide from read_file, or picture name/alt/filename.'
              },
              replace_with: {
                type: 'string',
                description: 'Local PNG/JPG path to replace the picture while keeping position and box size.'
              },
              fit: {
                type: 'string',
                enum: ['crop', 'contain'],
                description:
                  'Aspect-ratio fit inside the existing box: "crop" (default, proportional center-crop via a:srcRect) or "contain" (proportional letterbox via a:fillRect).'
              },
              delete: { type: 'boolean', description: 'Set true with "picture" to delete the picture.' },
              set_title: { type: 'string', description: 'New title text for the slide.' },
              bullets: {
                type: 'array',
                items: { type: 'string' },
                description: 'Replacement bullet items for the slide body placeholder (inherits first item format).'
              },
              notes: { type: 'string', description: 'Replacement speaker notes text for the slide.' },
              table: { type: 'integer', description: '1-based table number on the slide (optional if only one).' },
              cell: { type: 'string', description: 'A1 cell address such as "B2".' },
              value: {
                anyOf: [{ type: 'string' }, { type: 'number' }],
                description: 'New cell text or number value.'
              }
            }
          }
        },
        save_as: {
          type: 'string',
          description: 'Optional output .pptx path; omit to update "path" in place.'
        }
      },
      required: ['path', 'changes']
    }
  }
]
