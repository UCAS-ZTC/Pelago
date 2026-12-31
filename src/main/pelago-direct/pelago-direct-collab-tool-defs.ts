// Flat 4-dialect-safe JSON Schemas (Anthropic / OpenAI / Responses / Gemini) for Pelago Direct native collaboration tools.
import { mergeOrderedItems, mergeOrderedNames } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  cardIrToolsForGroup,
  cardToolNamesForGroup,
  type CardToolNameInGroup
} from '../pelago-tools'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'
import { PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS } from './pelago-direct-collab-tool-defs-ops'
import { PELAGO_DIRECT_DASHBOARD_CARD_TOOL } from './pelago-direct-collab-tool-defs-cards'
import { PELAGO_DIRECT_APPROVAL_TOOLS } from './pelago-direct-collab-tool-defs-approval'
import { PELAGO_DIRECT_MODEL_SUBRUN_TOOLS } from './pelago-direct-collab-tool-defs-model'
import { PELAGO_DIRECT_COMPANY_TOOLS } from './pelago-direct-collab-tool-defs-company'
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
import {
  PELAGO_DIRECT_QUESTION_TOOL_NAMES,
  PELAGO_DIRECT_QUESTION_TOOLS
} from './pelago-direct-collab-tool-defs-questions'
import {
  isPelagoDirectAutomationToolName,
  PELAGO_DIRECT_AUTOMATION_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_TOOLS,
  selectDirectCollabTools
} from './pelago-direct-collab-tool-defs-automation'
import {
  PELAGO_DIRECT_RUNS_TOOL_NAMES,
  PELAGO_DIRECT_RUNS_TOOLS
} from './pelago-direct-collab-tool-defs-runs'
export {
  isPelagoDirectA2aToolName,
  isPelagoDirectAutomationToolName,
  isPelagoDirectDevAndArtifactToolName,
  isPelagoDirectSubordinateToolName
}

export const HANDWRITTEN_COLLAB_TOOL_NAMES = [
  'delegation_report', 'delegation_escalate', 'delegation_action',
  'delegation_list', ...PELAGO_DIRECT_QUESTION_TOOL_NAMES,
  'approval_decide', 'approval_request', 'model_runs', 'model_stop', 'teammate_send', 'teammate_reply', 'dashboard_card_upsert',
  'pipeline_list', 'pipeline_create', 'pipeline_run', 'pipeline_run_status',
  'shared_memory_read', 'shared_memory_write', 'im_send_file', 'company_tool_add', 'company_overview',
  ...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  ...PELAGO_DIRECT_A2A_TOOL_NAMES,
  ...PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES,
  ...PELAGO_DIRECT_AUTOMATION_TOOL_NAMES,
  ...PELAGO_DIRECT_RUNS_TOOL_NAMES
] as const

export type PelagoDirectCollabToolName =
  | CardToolNameInGroup<'collab'>
  | (typeof HANDWRITTEN_COLLAB_TOOL_NAMES)[number]

export const PELAGO_DIRECT_COLLAB_TOOL_NAMES = mergeOrderedNames<PelagoDirectCollabToolName>({
  tableName: 'PELAGO_DIRECT_COLLAB_TOOL_NAMES',
  generated: cardToolNamesForGroup('collab'),
  handwritten: HANDWRITTEN_COLLAB_TOOL_NAMES,
  insertBefore: {
    delegation_dispatch: 'delegation_report',
    draft_email: 'company_tool_add'
  }
})

const COLLAB_TOOL_NAME_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_COLLAB_TOOL_NAMES)
const READ_ONLY_COLLAB_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.readOnlyCollab === true
)

export function isPelagoDirectCollabToolName(name: string): name is PelagoDirectCollabToolName {
  return COLLAB_TOOL_NAME_SET.has(name)
}

export function isReadOnlyDirectCollabToolName(name: string): boolean {
  return isPelagoDirectCollabToolName(name) && READ_ONLY_COLLAB_TOOLS.has(name)
}

/** Hand-written native collaboration tools not yet migrated to tool cards. */
export const HANDWRITTEN_COLLAB_TOOLS: readonly ModelFabricIrTool[] = [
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
  ...PELAGO_DIRECT_QUESTION_TOOLS,
  ...PELAGO_DIRECT_APPROVAL_TOOLS,
  ...PELAGO_DIRECT_MODEL_SUBRUN_TOOLS,
  ...PELAGO_DIRECT_COMPANY_TOOLS,
  ...PELAGO_DIRECT_TEAMMATE_TOOLS,
  PELAGO_DIRECT_DASHBOARD_CARD_TOOL,
  ...PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS,
  ...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
  ...PELAGO_DIRECT_A2A_TOOLS,
  ...PELAGO_DIRECT_SUBORDINATE_TOOLS,
  ...PELAGO_DIRECT_AUTOMATION_TOOLS,
  ...PELAGO_DIRECT_RUNS_TOOLS
]

export const PELAGO_DIRECT_COLLAB_TOOLS: readonly ModelFabricIrTool[] = mergeOrderedItems({
  tableName: 'PELAGO_DIRECT_COLLAB_TOOLS',
  generated: cardIrToolsForGroup('collab'),
  handwritten: HANDWRITTEN_COLLAB_TOOLS,
  getKey: (tool) => tool.name,
  insertBefore: {
    delegation_dispatch: 'delegation_report',
    draft_email: 'workspace_list'
  }
})

/** Selects role- and mode-scoped native collaboration tools for a bot-home or workspace-bound persona session. */
export function selectDirectCollabToolsForSession(
  input: Parameters<typeof selectDirectCollabTools>[1]
): readonly ModelFabricIrTool[] {
  return selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, input)
}
