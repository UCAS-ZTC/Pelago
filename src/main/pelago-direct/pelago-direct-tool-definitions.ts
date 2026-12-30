// Canonical 9 Tier-B tool schemas (4-dialect JSON Schema safe: Anthropic / OpenAI / Responses / Gemini).
import type { AgentSessionExecutionOptions } from '../../shared/agent-session/options/protocol/agent-session-execution-options'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { PELAGO_DIRECT_REFERENCE_TOOL } from './pelago-direct-reference-tool'
import { PELAGO_DIRECT_PRESENTATION_TOOLS } from '../pelago-presentations/pelago-presentation-tool-defs'
import { PELAGO_DIRECT_OFFICE_TOOLS } from '../pelago-office-files/pelago-office-tool-defs'
import { PELAGO_DIRECT_PTC_TOOL } from './ptc/pelago-direct-ptc-tool-def'

export type PelagoDirectInteractionMode = NonNullable<
  AgentSessionExecutionOptions['interactionMode']
>
export type PelagoDirectPermissionMode = 'ask' | 'accept-edits' | 'full-access'

export const PELAGO_DIRECT_TOOL_NAMES = [
  'read_file',
  'list_files',
  'grep',
  'write_file',
  'edit_file',
  'delete_file',
  'run_shell',
  'run_batch_script',
  'ask_user_question',
  'extract_grounded',
  'resolve_reference',
  'generate_presentation',
  'verify_presentation',
  'create_document',
  'create_spreadsheet',
  'web_search',
  'web_fetch',
  'vault_list_credentials',
  'vault_http_request',
  'server_run',
  'server_copy',
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot'
] as const
export type PelagoDirectToolName = (typeof PELAGO_DIRECT_TOOL_NAMES)[number]

const PELAGO_DIRECT_TOOL_NAME_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_TOOL_NAMES)

export function isPelagoDirectToolName(name: string): name is PelagoDirectToolName {
  return PELAGO_DIRECT_TOOL_NAME_SET.has(name)
}

/** 9 sandboxed workspace tools with flat JSON Schemas compatible with all 4 Model Fabric dialects. */
export const PELAGO_DIRECT_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'read_file',
    description:
      'Read a text, document, or image file (including PNG/JPG/GIF/WebP pictures with size and orientation, PDF with automatic Vision OCR for scanned pages, DOCX, XLSX, PPTX, CSV/TSV) inside the workspace or an authorized project/attachment. DOCX reports page/word/structure counts and XLSX reports cell addresses, formulas, values, and formats—read the file directly to check page counts, formulas, or image size, no script needed. Long documents automatically include a Document Map (TOC/pages/worksheets) and support targeted slicing via start_page/end_page, sheet_name, start_line/end_line, or outline_only.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative path, or absolute path inside an authorized read-only project workspace / attachment.'
        },
        start_line: { type: 'integer', description: '1-based inclusive start line.' },
        end_line: { type: 'integer', description: '1-based inclusive end line.' },
        start_page: {
          type: 'integer',
          description: 'Optional 1-based inclusive start page (PDF) or slide (PPTX).'
        },
        end_page: {
          type: 'integer',
          description: 'Optional 1-based inclusive end page (PDF) or slide (PPTX).'
        },
        sheet_name: {
          type: 'string',
          description: 'Optional worksheet name filter for Excel (.xlsx) workbooks.'
        },
        outline_only: {
          type: 'boolean',
          description:
            'When true, return only the lightweight Document Map (TOC, page count, headings, or sheet dimensions) without full body text.'
        },
        hashline: {
          type: 'boolean',
          description:
            'When true, prefix each line with a compact content anchor "LINE#HASH| content" (e.g. "42#a7| const x = 1") for edit_file hashline_edits.'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'list_files',
    description:
      'List files inside the workspace (or an authorized read-only project workspace directory) respecting ignore rules.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Optional relative subdirectory (default "."), or absolute path inside an authorized read-only project workspace.'
        },
        query: { type: 'string', description: 'Optional case-insensitive path substring filter.' },
        max_results: { type: 'integer', description: 'Maximum files to return (default 200).' }
      }
    }
  },
  {
    name: 'grep',
    description:
      'Search text or regex matches across files inside the workspace (or an authorized read-only project workspace directory).',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Search text or regular expression pattern.' },
        path: {
          type: 'string',
          description:
            'Optional relative subdirectory (default "."), or absolute path inside an authorized read-only project workspace.'
        },
        glob: { type: 'string', description: 'Optional file glob filter (e.g. "*.ts").' },
        case_sensitive: { type: 'boolean', description: 'Match case strictly (default false).' },
        regex: { type: 'boolean', description: 'Treat pattern as regex (default false).' },
        max_results: { type: 'integer', description: 'Maximum matches (default 100).' }
      },
      required: ['pattern']
    }
  },
  {
    name: 'write_file',
    description:
      'Create or overwrite a UTF-8 text file inside the workspace or an authorized Shared Deliverable Workspace (by absolute path).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative path, or absolute path inside an authorized Shared Deliverable Workspace.'
        },
        content: { type: 'string', description: 'Full UTF-8 file contents to write.' }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'edit_file',
    description:
      'Edit an existing file in the workspace or an authorized Shared Deliverable Workspace via exact old_text/new_text replacement OR content-anchored hashline_edits (from read_file with hashline: true) and emit a diff.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative path, or absolute path inside an authorized Shared Deliverable Workspace.'
        },
        old_text: { type: 'string', description: 'Exact text to find and replace.' },
        new_text: { type: 'string', description: 'Replacement text.' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence (default false).' },
        hashline_edits: {
          type: 'array',
          description:
            'Anchored line edits using LINE#HASH tags from read_file(hashline: true). Alternative to old_text/new_text.',
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['replace', 'insert_after', 'delete'] },
              anchor: { type: 'string', description: 'Target line anchor "LINE#HASH" (e.g. "42#a7").' },
              end_anchor: { type: 'string', description: 'Optional inclusive end anchor for range replace/delete.' },
              content: { type: 'string', description: 'Replacement or inserted text (multiline allowed).' }
            },
            required: ['op', 'anchor']
          }
        }
      },
      required: ['path']
    }
  },
  {
    name: 'delete_file',
    description:
      'Delete a regular file inside the workspace or an authorized Shared Deliverable Workspace (never directories or symlinks).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative path, or absolute path inside an authorized Shared Deliverable Workspace.'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'run_shell',
    description:
      'Run a shell command inside the workspace directory with a bounded timeout. In default Ask mode, arbitrary shell commands pause the whole turn waiting for manual owner approval—do NOT use run_shell for ls/dir/find/tree/cat/head/date/pwd or probing parent folders; always use list_files, read_file, and grep instead. Do NOT run a script to check, re-read, or count pages, words, characters, or Excel formulas: read_file and Office write tools already report them. When invoking governed `pelago bot ...` commands, run ONE single standalone command per call (never chain with `&&`, `;`, or `|`, and avoid double quotes inside single quotes—save rich/structured outputs into shared deliverable files instead).',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command string to execute.' },
        purpose: { type: 'string', description: 'One short sentence in the language of the user: what this command does for them and why it is needed, without technical words. Whoever is asked to approve the command reads it first.' },
        cwd: { type: 'string', description: 'Optional relative working subdirectory.' },
        timeout_ms: { type: 'integer', description: 'Timeout in ms (default 30000, max 300000).' }
      },
      required: ['command', 'purpose']
    }
  },
  {
    name: 'ask_user_question',
    description: 'Ask the user a structured clarifying question and wait for their answer.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Clear question prompt for the user.' },
        header: { type: 'string', description: 'Short card header.' },
        multi_select: { type: 'boolean', description: 'Allow selecting multiple options.' },
        allow_free_text: { type: 'boolean', description: 'Allow free-text reply (default true).' },
        options: {
          type: 'array',
          description: 'Optional selectable answer choices.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Stable option identifier.' },
              label: { type: 'string', description: 'Short option label.' },
              description: { type: 'string', description: 'Optional explanation.' }
            },
            required: ['label']
          }
        }
      },
      required: ['question']
    }
  },
  {
    name: 'extract_grounded',
    description:
      'Extract or deterministically verify structured facts grounded to exact UTF-16 character offsets and line numbers in a workspace file, inline text, or a saved web_fetch snapshot artifact (via artifact_id), persisting a claim-verified VerifiedArtifact.',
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
          description: 'Optional 1-based start page/slide when grounding a specific slice of a long PDF/PPTX file_path.'
        },
        end_page: {
          type: 'integer',
          description: 'Optional 1-based end page/slide when grounding a specific slice of a long PDF/PPTX file_path.'
        },
        sheet_name: {
          type: 'string',
          description: 'Optional worksheet name when grounding a specific sheet of an XLSX file_path.'
        },
        text: { type: 'string', description: 'Inline source text (alternative to file_path and artifact_id).' },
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
    }
  },
  PELAGO_DIRECT_REFERENCE_TOOL,
  ...PELAGO_DIRECT_PRESENTATION_TOOLS,
  ...PELAGO_DIRECT_OFFICE_TOOLS,
  PELAGO_DIRECT_PTC_TOOL
]
