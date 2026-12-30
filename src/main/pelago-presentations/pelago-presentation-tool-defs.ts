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
      'Edit an existing .pptx in place or save a copy via save_as; untouched slides, masters, themes, animations, and media stay byte-identical. All changes are validated before writing once. Ordered changes: 1) {"slide"?:3,"replace":"old","with":"new","all"?:true} (cross-run across boxes, tables, groups, notes); 2) {"add_slide":{"after":5|"end","title":"...","bullets"?:[...],"notes"?:...,"layout"?:...}} (inherits deck layout/style), {"delete_slide":5}, {"move_slide":5,"to":2}, {"duplicate_slide":2}; 3) {"slide":3,"add_picture":"img.jpg","place"?:"right"|"left"|"bottom"|"full"|"center","alt"?:...} (keeps aspect ratio; auto fills empty placeholder/open space/right; shrinks body box without overlap), {"slide":3,"picture":1|"name","replace_with":"img.jpg","fit"?:"crop"|"contain"} or {"delete":true}; 4) {"slide":3,"set_title":"..."}, {"slide":3,"bullets":[...]}, {"slide":3,"notes":"..."}; 5) {"slide":3,"table":1,"cell":"B2","value":"..."}; 6) {"slide":4,"chart":1,"set":{"Series":{"Dec":1400}}} or {"slide":4,"chart":1,"categories":[...],"series":[{"name":"...","values":[...]}]} (column/bar/line/area/pie/doughnut; updates chart & embedded Excel). Read with read_file first.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Existing .pptx path.' },
        changes: {
          type: 'array',
          description:
            'Atomic edit list: replace, add_slide, delete_slide, move_slide, duplicate_slide, add_picture, picture, set_title, bullets, notes, table+cell, or chart.',
          items: {
            type: 'object',
            properties: {
              slide: { type: 'integer', description: '1-based slide number (optional for replace).' },
              replace: { type: 'string', description: 'Exact text to find.' },
              with: { type: 'string', description: 'Replacement text.' },
              all: { type: 'boolean', description: 'Replace every match.' },
              add_slide: {
                type: 'object',
                description: '{after: n|"end", title, bullets?, notes?, layout?}.'
              },
              delete_slide: { type: 'integer', description: 'Slide number to delete.' },
              move_slide: { type: 'integer', description: 'Slide number to move.' },
              to: { type: 'integer', description: 'Destination slide number for move_slide.' },
              duplicate_slide: { type: 'integer', description: 'Slide number to duplicate after itself.' },
              add_picture: { type: 'string', description: 'Local PNG/JPG path to insert.' },
              place: {
                type: 'string',
                enum: ['right', 'left', 'bottom', 'full', 'center'],
                description: 'Target area for add_picture (omit for auto).'
              },
              alt: { type: 'string', description: 'Alt text for add_picture.' },
              picture: {
                anyOf: [{ type: 'integer' }, { type: 'string' }],
                description: '1-based picture number, name, alt, or filename.'
              },
              replace_with: { type: 'string', description: 'Replacement PNG/JPG path.' },
              fit: { type: 'string', enum: ['crop', 'contain'], description: 'Fit inside box ("crop" default).' },
              delete: { type: 'boolean', description: 'Set true with "picture" to delete.' },
              set_title: { type: 'string', description: 'New slide title.' },
              bullets: { type: 'array', items: { type: 'string' }, description: 'Replacement bullet items.' },
              notes: { type: 'string', description: 'Replacement speaker notes.' },
              table: { type: 'integer', description: '1-based table number.' },
              cell: { type: 'string', description: 'A1 cell address (e.g. "B2").' },
              value: { anyOf: [{ type: 'string' }, { type: 'number' }], description: 'New cell value.' },
              chart: { type: 'integer', description: '1-based chart number.' },
              set: { type: 'object', description: 'Partial chart update: {seriesNameOrNum: {category: number}}.' },
              categories: { type: 'array', items: { type: 'string' }, description: 'Replacement chart categories.' },
              series: {
                type: 'array',
                items: { type: 'object' },
                description: 'Replacement chart series: [{name, values}].'
              }
            }
          }
        },
        save_as: { type: 'string', description: 'Optional output .pptx path.' }
      },
      required: ['path', 'changes']
    }
  }
]
