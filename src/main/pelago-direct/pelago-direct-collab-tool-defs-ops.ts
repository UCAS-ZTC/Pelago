// Pipeline & Shared Memory flat 4-dialect-safe JSON schemas for Pelago Direct native collaboration tools.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'pipeline_list',
    description: 'List configured SOP Pipelines available to trigger on this host.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled_only: { type: 'boolean', description: 'Return only enabled pipelines (default true).' }
      }
    }
  },
  {
    name: 'pipeline_run',
    description: 'Trigger an SOP Pipeline run (subject to host security scope and authority checks).',
    inputSchema: {
      type: 'object',
      properties: {
        pipeline_id: { type: 'string', description: 'Target SOP pipeline ID.' },
        input_json: {
          type: 'string',
          description: 'Optional JSON object string containing pipeline input parameters.'
        },
        worktree_id: {
          type: 'string',
          description: 'Optional target git worktree ID to bind to the pipeline run.'
        }
      },
      required: ['pipeline_id']
    }
  },
  {
    name: 'pipeline_run_status',
    description: 'Inspect status of a specific pipeline run (`run_id`) or recent runs initiated by you.',
    inputSchema: {
      type: 'object',
      properties: {
        run_id: { type: 'string', description: 'Specific pipeline run ID to inspect.' },
        pipeline_id: { type: 'string', description: 'Optional filter by pipeline ID when listing runs.' },
        limit: { type: 'integer', description: 'Maximum runs to list (default 10, max 25).' }
      }
    }
  },
  {
    name: 'shared_memory_read',
    description: 'Read or search Company Shared Memory (`company`) or your authorized Department Shared Memory (`department`).',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['company', 'department'],
          description: 'Memory scope to read.'
        },
        department_id: {
          type: 'string',
          description: 'Department ID (required when `scope` is `department`; defaults to your own department).'
        },
        query: {
          type: 'string',
          description: 'Optional keyword search query (supported for `company` scope).'
        }
      },
      required: ['scope']
    }
  },
  {
    name: 'shared_memory_write',
    description:
      'Add or propose an update to Company Shared Memory or Department Shared Memory (strictly obeys company governance policy and creates an owner approval proposal when required).',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['company', 'department'],
          description: 'Target memory scope.'
        },
        mode: {
          type: 'string',
          enum: ['append', 'replace'],
          description: '`append` adds a fact/bullet (recommended); `replace` replaces department memory text.'
        },
        text: { type: 'string', description: 'Memory fact or Markdown note to record.' },
        department_id: {
          type: 'string',
          description: 'Department ID when `scope` is `department` (defaults to your own department).'
        },
        reason: { type: 'string', description: 'Short explanation of why this memory update is useful.' },
        artifact_id: {
          type: 'string',
          description: 'Optional VerifiedArtifact ID (`art_...`) backing this company memory fact.'
        }
      },
      required: ['scope', 'text']
    }
  },
  {
    name: 'im_send_file',
    description:
      'Send a generated report, document, spreadsheet, or image from your workspace or deliverables folder directly back to the owner via paired IM (Feishu/Telegram). Secrets are scrubbed automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Workspace-relative or authorized deliverable file path to send (<= 10 MB; images <= 5 MB).'
        },
        caption: {
          type: 'string',
          description: 'Optional short summary caption sent along with the file.'
        },
        channel: {
          type: 'string',
          enum: ['feishu', 'telegram'],
          description: 'Optional specific IM channel; omit to reply automatically on the active paired channel.'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'draft_email',
    description:
      'Create a reviewable email draft in Pelago Email Draft-Only Bridge (DLP-checked; autonomous sending is structurally disabled — the human owner reviews and exports/sends externally).',
    inputSchema: {
      type: 'object',
      properties: {
        to: {
          type: 'array',
          description: 'Recipient email addresses (1 to 20).',
          items: { type: 'string' }
        },
        cc: {
          type: 'array',
          description: 'Optional CC email addresses.',
          items: { type: 'string' }
        },
        subject: { type: 'string', description: 'Email subject line.' },
        body: { type: 'string', description: 'Plain-text email draft body (secrets are blocked by outbound DLP).' },
        in_reply_to: { type: 'string', description: 'Optional RFC Message-ID this draft replies to.' },
        source_email_id: { type: 'string', description: 'Optional ingested inbox item ID this draft responds to.' }
      },
      required: ['to', 'subject', 'body']
    }
  }
]
