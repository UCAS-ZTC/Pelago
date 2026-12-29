// Pipeline & Shared Memory flat 4-dialect-safe JSON schemas for Pelago Direct native collaboration tools.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'pipeline_list',
    description:
      'List the workflows you can start, or, with `tools_of`, the tools the owner added that this colleague can use (servers with their operations, and skills). Look there before a plan names one.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled_only: { type: 'boolean', description: 'Return only enabled workflows (default true).' },
        tools_of: { type: 'string', description: 'An employee name, yours included.' }
      }
    }
  },
  {
    name: 'pipeline_create',
    description:
      "Hand in the whole plan of a multi-step workflow, new or changed. The owner sees it as a card and nothing runs before they say yes. Use it when several employees hand work on, a step needs checking, or work with the owner's own tools comes back regularly; for a simple timed reminder use the automation schedule command. Ask the owner back at most once, only for what you cannot do without, all questions in one message; put everything else you decided into `assumptions`.",
    inputSchema: {
      type: 'object',
      properties: {
        pipeline_id: {
          type: 'string',
          description: 'Only to change a plan or workflow of yours: its id.'
        },
        name: { type: 'string', description: 'Short workflow name.' },
        goal: { type: 'string', description: 'What the owner gets out of it, in one or two sentences.' },
        steps: {
          type: 'array',
          description: '1 to 8 steps in order.',
          items: {
            type: 'object',
            properties: {
              employee: { type: 'string', description: 'Name of who does it (your own if it is you).' },
              title: { type: 'string', description: 'Short step title.' },
              task: { type: 'string', description: 'What to do, written to that employee.' },
              how: { type: 'string', description: "How to do it, in the owner's words where they gave any." },
              tools: {
                type: 'array',
                description:
                  'What it needs: web, browser, files, documents (Word, Excel, PPT, PDF), programs; or only "none" when it just writes or judges text that is already there.',
                items: {
                  type: 'string',
                  enum: ['web', 'browser', 'files', 'documents', 'programs', 'none']
                }
              },
              own_tools: {
                type: 'array',
                description:
                  "Tools the owner added themselves (see pipeline_list tools_of). The owner's yes covers exactly the operations named here.",
                items: {
                  type: 'object',
                  properties: {
                    kind: { type: 'string', enum: ['mcp', 'skill', 'program'] },
                    name: { type: 'string', description: 'As it is installed.' },
                    purpose: { type: 'string', description: 'What the step uses it for.' },
                    operations: {
                      type: 'array',
                      description: 'For mcp: the operations the step may call.',
                      items: { type: 'string' }
                    },
                    must_use: {
                      type: 'boolean',
                      description: 'The step is not done without it (default: when the task names it).'
                    }
                  },
                  required: ['name', 'purpose']
                }
              },
              cautions: {
                type: 'array',
                description: 'What to mind in this step.',
                items: { type: 'string' }
              },
              review: {
                type: 'object',
                description: 'Who checks it and sends it back.',
                properties: {
                  employee: { type: 'string', description: 'Name of who checks.' },
                  criteria: { type: 'string', description: 'What is checked, point by point.' },
                  max_rounds: { type: 'integer', description: 'Tries in all, 1 to 5 (default 3).' },
                  if_still_failing: {
                    type: 'string',
                    enum: ['ask_owner', 'use_last'],
                    description: 'After the last try: wait for the owner (default) or keep the last draft.'
                  }
                },
                required: ['employee', 'criteria']
              },
              ask_owner_after: {
                type: 'boolean',
                description: 'Wait for the owner before the next step (default false).'
              }
            },
            required: ['employee', 'task']
          }
        },
        cautions: {
          type: 'array',
          description: 'What to mind in every step.',
          items: { type: 'string' }
        },
        assumptions: {
          type: 'array',
          description: 'What the owner did not say and you decided.',
          items: { type: 'string' }
        },
        questions: {
          type: 'array',
          description: 'Up to 4 short field names the owner fills in before each run.',
          items: { type: 'string' }
        },
        schedule: {
          type: 'string',
          description:
            'When it runs: a 5-field cron (e.g. "0 9 * * 1-5"), or "manual" when somebody starts it.'
        },
        timezone: { type: 'string', description: "IANA name; default this computer's." },
        show_on_home: {
          type: 'boolean',
          description: 'Show the last result on a card on Home (default true); needs no step of its own.'
        },
        report_in_chat: {
          type: 'boolean',
          description: 'A short report in this chat after each run (default true); needs no step of its own.'
        }
      },
      required: ['name', 'goal', 'steps', 'schedule']
    }
  },
  {
    name: 'pipeline_run',
    description:
      'Start a workflow; pause, resume or cancel a run you started; or pass on what the owner answered to a plan you handed in (`confirm_plan`, `try_plan`, `discard_plan`), only after they answered.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['start', 'pause', 'resume', 'cancel', 'confirm_plan', 'try_plan', 'discard_plan'],
          description: 'Default start.'
        },
        pipeline_id: { type: 'string', description: 'To start it, or for an answer to its plan.' },
        run_id: { type: 'string', description: 'To pause, resume or cancel.' },
        revision: { type: 'integer', description: 'For an answer: the revision the owner answered.' },
        input_json: {
          type: 'string',
          description: 'For start: JSON object with the values the workflow asks for.'
        },
        worktree_id: {
          type: 'string',
          description: 'For start: optional git worktree to work in.'
        }
      }
    }
  },
  {
    name: 'pipeline_run_status',
    description: 'Look at one workflow run (`run_id`), with its result once it has finished, or at the recent runs you started. To tell the owner how a run went, wait for it with `wait_seconds` instead of looking again and again.',
    inputSchema: {
      type: 'object',
      properties: {
        run_id: { type: 'string', description: 'Specific pipeline run ID to inspect.' },
        wait_seconds: { type: 'integer', description: 'With run_id: wait up to this long (max 120) for the run to finish or to need somebody.' },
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
