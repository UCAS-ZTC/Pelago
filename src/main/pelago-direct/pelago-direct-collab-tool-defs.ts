// Flat 4-dialect-safe JSON Schemas (Anthropic / OpenAI / Responses / Gemini) for Pelago Direct native collaboration tools.
import type { Bot } from '../../shared/bot-types'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { PELAGO_ROUTABLE_TIERS } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'
import { PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS } from './pelago-direct-collab-tool-defs-ops'
import { PELAGO_DIRECT_APPROVAL_TOOL } from './pelago-direct-collab-tool-defs-approval'
import { canBotSeeCompanyOverview, PELAGO_DIRECT_COMPANY_TOOLS } from './pelago-direct-collab-tool-defs-company'
import { PELAGO_DIRECT_TEAMMATE_TOOLS } from './pelago-direct-collab-tool-defs-teammate'
import {
  isPelagoDirectA2aToolName,
  PELAGO_DIRECT_A2A_TOOL_NAMES,
  PELAGO_DIRECT_A2A_TOOLS
} from './pelago-direct-collab-tool-defs-a2a'
import {
  isPelagoDirectDevAndArtifactToolName,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS
} from './pelago-direct-collab-tool-defs-dev'
import {
  isPelagoDirectSubordinateToolName,
  PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES,
  PELAGO_DIRECT_SUBORDINATE_TOOLS
} from './pelago-direct-collab-tool-defs-subordinate'
export {
  isPelagoDirectA2aToolName,
  isPelagoDirectDevAndArtifactToolName,
  isPelagoDirectSubordinateToolName
}

export const PELAGO_DIRECT_COLLAB_TOOL_NAMES = [
  'delegation_dispatch', 'delegation_report', 'delegation_escalate', 'delegation_action',
  'delegation_list', 'approval_decide', 'teammate_send', 'teammate_reply', 'dashboard_card_upsert',
  'pipeline_list', 'pipeline_create', 'pipeline_run', 'pipeline_run_status',
  'shared_memory_read', 'shared_memory_write', 'im_send_file', 'draft_email', 'company_tool_add', 'company_overview',
  ...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  ...PELAGO_DIRECT_A2A_TOOL_NAMES,
  ...PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES
] as const

export type PelagoDirectCollabToolName = (typeof PELAGO_DIRECT_COLLAB_TOOL_NAMES)[number]

const COLLAB_TOOL_NAME_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_COLLAB_TOOL_NAMES)
const READ_ONLY_COLLAB_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.readOnlyCollab === true
)
const MANAGER_ONLY_COLLAB_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.managerOnly === true
)

export function isPelagoDirectCollabToolName(name: string): name is PelagoDirectCollabToolName {
  return COLLAB_TOOL_NAME_SET.has(name)
}

export function isReadOnlyDirectCollabToolName(name: string): boolean {
  return isPelagoDirectCollabToolName(name) && READ_ONLY_COLLAB_TOOLS.has(name)
}

/** 11 structured native collaboration tools (strictly flat schemas: no oneOf/anyOf/$ref). */
export const PELAGO_DIRECT_COLLAB_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'delegation_dispatch',
    description:
      'Dispatch a supervised directive downward to a subordinate or department (`dept:<Name>`). Pelago automatically tracks progress and wakes you upon completion, failure, or stall.',
    inputSchema: {
      type: 'object',
      properties: {
        to_bot: {
          type: 'string',
          description: 'Subordinate bot name/ID, or `dept:<DepartmentName>`.'
        },
        title: { type: 'string', description: 'Short directive title (<= 120 chars).' },
        body: {
          type: 'string',
          description: 'Full detailed task instructions (multiline and Chinese punctuation fully supported).'
        },
        acceptance_criteria: {
          type: 'string',
          description: 'Optional objective criteria defining when this task is complete.'
        },
        batch_id: {
          type: 'string',
          description: 'Optional batch identifier shared across parallel fan-out tasks.'
        },
        expected_count: {
          type: 'integer',
          description: 'Total tasks in this parallel batch (used with batch_id).'
        },
        parent_delegation_id: {
          type: 'string',
          description: 'Optional parent delegation ID (`D-...`) when breaking down a larger directive.'
        },
        notify_policy: {
          type: 'string',
          enum: ['each', 'batch_all', 'fail_fast_cancel'],
          description: 'When to wake you: `each`, `batch_all` (interim review as each arrives plus Batch Complete), or `fail_fast_cancel`.'
        },
        shared_files: {
          type: 'array',
          description: 'Optional readable file paths (up to 5, <= 20 MB each) copied to the assignee under received/<delegationId>/ to share one gathered dataset across tasks.',
          items: { type: 'string' }
        },
        tier: {
          type: 'string',
          enum: [...PELAGO_ROUTABLE_TIERS],
          description: 'Optional: the tier that suits the sub-agents of the subordinate. The subordinate itself works on its own model.'
        },
        task_kind: {
          type: 'string',
          enum: ['delegation_code', 'delegation_general'],
          description: 'Optional routing task kind (`delegation_code` for coding/debugging, `delegation_general` for non-code tasks).'
        },
        specialty: { type: 'string', description: 'Optional: the specialty that suits the sub-agents of the subordinate.' },
        timeout_minutes: { type: 'integer', description: 'Optional stall timeout in minutes.' }
      },
      required: ['to_bot', 'title', 'body']
    }
  },
  {
    name: 'delegation_report',
    description:
      'Submit your completed deliverable report upward for an assigned delegation. Prefer this native tool over shell commands.',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: {
          type: 'string',
          description: 'Optional delegation ID (`D-...`); defaults to the active delegation bound to this session.'
        },
        summary: {
          type: 'string',
          description: 'Concise, clear deliverable summary (multiline & quotes supported).'
        },
        deliverable_paths: {
          type: 'array',
          description: 'Optional absolute paths of deliverable files written into your workspace or Shared Deliverable Workspaces.',
          items: { type: 'string' }
        },
        checks: {
          type: 'array',
          description: 'Optional list of checks you ran and their outcomes (one sentence each, max 12).',
          items: { type: 'string' }
        },
        artifact_ids: {
          type: 'array',
          description: 'Optional VerifiedArtifact IDs (`art_...`) produced by `extract_grounded` or received from subordinates.',
          items: { type: 'string' }
        }
      },
      required: ['summary']
    }
  },
  {
    name: 'delegation_escalate',
    description: 'Escalate a blocker or warning upward to your direct manager or owner.',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: {
          type: 'string',
          description: 'Optional delegation ID (`D-...`) currently blocked.'
        },
        reason: { type: 'string', description: 'Clear explanation of the blocker and what is needed.' },
        severity: {
          type: 'string',
          enum: ['warn', 'blocker'],
          description: 'Escalation severity (default `blocker`).'
        }
      },
      required: ['reason']
    }
  },
  {
    name: 'delegation_action',
    description: 'Accept, reject (with rework feedback), or cancel a delegation, or batch-accept reported delegations you issued (`action: "accept"` with `batch_id`).',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: { type: 'string', description: 'Target delegation ID (`D-...`). Pass either `delegation_id` or `batch_id`.' },
        batch_id: { type: 'string', description: 'Batch ID to accept all reported delegations you issued (only with `action: "accept"`).' },
        action: { type: 'string', enum: ['accept', 'reject', 'cancel'], description: 'Settlement action to take.' },
        note: { type: 'string', description: 'Optional short note on what you checked when accepting.' },
        feedback: { type: 'string', description: 'Rework feedback (required when rejecting) or cancellation reason.' }
      },
      required: ['action']
    }
  },
  {
    name: 'delegation_list',
    description: 'List delegations visible to you (assigned to you, issued by you, or within your reporting tree).',
    inputSchema: {
      type: 'object',
      properties: {
        batch_id: { type: 'string', description: 'Optional batch ID filter.' },
        active_only: { type: 'boolean', description: 'Return only active/in-progress delegations.' },
        limit: { type: 'integer', description: 'Maximum rows to return (default 20, max 50).' }
      }
    }
  },
  PELAGO_DIRECT_APPROVAL_TOOL,
  ...PELAGO_DIRECT_COMPANY_TOOLS,
  ...PELAGO_DIRECT_TEAMMATE_TOOLS,
  {
    name: 'dashboard_card_upsert',
    description:
      'Create or update a live executive Briefing Dashboard card visible to the owner on the Company Mode Home page. It writes text and metrics; for a chart, add points to the saved card with the shell command `pelago bot card patch <card-id> --series <id> --x <label> --y <num> --create-chart`. Saving a card again replaces all of it, its charts too.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: {
          type: 'string',
          description: 'Stable slug ID matching `[a-z0-9][a-z0-9_-]{0,63}` (e.g. `q4-executive-brief`).'
        },
        title: { type: 'string', description: 'Clear card title.' },
        subtitle: { type: 'string', description: 'Optional short subtitle or timestamp context.' },
        status: {
          type: 'string',
          enum: ['ok', 'warn', 'error', 'info', 'neutral'],
          description: 'Visual status tone (default `info`).'
        },
        markdown: {
          type: 'string',
          description: 'Structured Markdown summary body rendered inside the card.'
        },
        metrics: {
          type: 'array',
          description: 'Optional KPI metrics displayed as compact tiles.',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Metric label.' },
              value: { type: 'string', description: 'Formatted metric value.' },
              delta: { type: 'string', description: 'Optional delta string (e.g. `+12%`).' },
              trend: { type: 'string', enum: ['up', 'down', 'flat'] }
            },
            required: ['label', 'value']
          }
        },
        tags: {
          type: 'array',
          description: 'Optional short topic tags (up to 6).',
          items: { type: 'string' }
        },
        shared: {
          type: 'boolean',
          description: 'Publish into shared company briefing feed instead of only your employee scope.'
        },
        span: {
          type: 'integer',
          enum: [1, 2],
          description: 'Card column width: `1` (normal) or `2` (wide).'
        }
      },
      required: ['card_id', 'title']
    }
  },
  ...PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS,
  ...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
  ...PELAGO_DIRECT_A2A_TOOLS,
  ...PELAGO_DIRECT_SUBORDINATE_TOOLS
]

/** Selects role- and mode-scoped native collaboration tools for a bot-home or workspace-bound persona session. */
export function selectDirectCollabToolsForSession(input: {
  bot: Bot | null
  isBotHomeSession: boolean
  hasBoundPersona?: boolean
  actsForOwner: boolean
  hasCollabServices: boolean
  policy?: PelagoGovernancePolicy
  readOnlyMode: ReadOnlySessionMode | null
  interactionMode: PelagoDirectInteractionMode
  /** False: no file can go to a chat app, so the tool for it would only fail. */
  hasChatApp?: boolean
  /** Live subordinate check from host org tree (overrides role default for `company_overview`). */
  hasSubordinates?: boolean
}): readonly ModelFabricIrTool[] {
  if (
    !input.hasCollabServices ||
    !input.actsForOwner ||
    !input.bot ||
    input.bot.paused ||
    input.readOnlyMode !== null
  ) {
    return []
  }
  const readOnlyOnly = input.interactionMode === 'plan' || input.interactionMode === 'ask'
  if (!input.isBotHomeSession) {
    // Workspace-bound SOP pipeline employee steps get the 4 native dev & evidence tools plus read/governed A2A tools (never org/hub mutations).
    if (!input.hasBoundPersona) {
      return []
    }
    return [...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS, ...PELAGO_DIRECT_A2A_TOOLS].filter((tool) =>
      readOnlyOnly ? READ_ONLY_COLLAB_TOOLS.has(tool.name as PelagoDirectCollabToolName) : true
    )
  }
  const policy = input.policy ?? 'balanced'
  const auth = effectiveBotAuthority(input.bot, policy)
  const canManageSubs = auth.manageSubordinates
  const canSeeOverview = canBotSeeCompanyOverview(input.bot, auth.role, canManageSubs, input.hasSubordinates)

  return PELAGO_DIRECT_COLLAB_TOOLS.filter((tool) => {
    const name = tool.name as PelagoDirectCollabToolName
    if (readOnlyOnly && !READ_ONLY_COLLAB_TOOLS.has(name)) { return false }
    if (name === 'company_overview') { return canSeeOverview }
    if (MANAGER_ONLY_COLLAB_TOOLS.has(name) && !canManageSubs) { return false }
    if (name === 'pipeline_create' && !auth.manageScopedEventRules) { return false }
    return name !== 'im_send_file' || input.hasChatApp !== false
  })
}
