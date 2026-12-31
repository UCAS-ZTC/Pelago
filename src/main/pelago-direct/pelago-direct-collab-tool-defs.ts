// Flat 4-dialect-safe JSON Schemas (Anthropic / OpenAI / Responses / Gemini) for Pelago Direct native collaboration tools.
import { mergeOrderedItems, mergeOrderedNames } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  cardIrToolsForGroup,
  cardToolNamesForGroup,
  isPelagoDirectA2aToolName,
  isPelagoDirectSubordinateToolName,
  type CardToolNameInGroup
} from '../pelago-tools'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'
import { PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS } from './pelago-direct-collab-tool-defs-ops'
import { PELAGO_DIRECT_MODEL_SUBRUN_TOOLS } from './pelago-direct-collab-tool-defs-model'
import {
  HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES,
  HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS,
  isPelagoDirectDevAndArtifactToolName
} from './pelago-direct-collab-tool-defs-dev'
import {
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS
} from './pelago-direct-collab-tool-defs-automation-manage'
import {
  isPelagoDirectAutomationToolName,
  selectDirectCollabTools
} from './pelago-direct-collab-tool-defs-automation'
export {
  isPelagoDirectA2aToolName,
  isPelagoDirectAutomationToolName,
  isPelagoDirectDevAndArtifactToolName,
  isPelagoDirectSubordinateToolName
}

export const HANDWRITTEN_COLLAB_TOOL_NAMES = [
  'model_runs',
  'model_stop',
  'pipeline_list',
  'pipeline_create',
  'pipeline_run',
  'pipeline_run_status',
  ...HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES,
  ...PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES
] as const

export type PelagoDirectCollabToolName =
  | CardToolNameInGroup<'collab'>
  | (typeof HANDWRITTEN_COLLAB_TOOL_NAMES)[number]

export const PELAGO_DIRECT_COLLAB_TOOL_NAMES = mergeOrderedNames<PelagoDirectCollabToolName>({
  tableName: 'PELAGO_DIRECT_COLLAB_TOOL_NAMES',
  generated: cardToolNamesForGroup('collab'),
  handwritten: HANDWRITTEN_COLLAB_TOOL_NAMES,
  insertBefore: {
    delegation_dispatch: 'model_runs',
    delegation_report: 'model_runs',
    delegation_escalate: 'model_runs',
    delegation_action: 'model_runs',
    delegation_list: 'model_runs',
    delegation_ask: 'model_runs',
    delegation_answer: 'model_runs',
    delegation_progress: 'model_runs',
    approval_decide: 'model_runs',
    approval_request: 'model_runs',
    teammate_send: 'pipeline_list',
    teammate_reply: 'pipeline_list',
    dashboard_card_upsert: 'pipeline_list',
    shared_memory_read: 'draft_email',
    shared_memory_write: 'draft_email',
    im_send_file: 'draft_email',
    draft_email: 'company_tool_add',
    company_tool_add: 'code_task_start',
    company_overview: 'code_task_start',
    workspace_list: 'code_task_start',
    artifact_inspect: 'automation_create',
    a2a_list_peers: 'automation_create',
    a2a_delegate: 'automation_create',
    subordinate_inspect: 'automation_create',
    subordinate_write: 'automation_create',
    governance_matrix: 'automation_create',
    run_result: 'automation_create'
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
  ...PELAGO_DIRECT_MODEL_SUBRUN_TOOLS,
  ...PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS,
  ...HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS,
  ...PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS
]

export const PELAGO_DIRECT_COLLAB_TOOLS: readonly ModelFabricIrTool[] = mergeOrderedItems({
  tableName: 'PELAGO_DIRECT_COLLAB_TOOLS',
  generated: cardIrToolsForGroup('collab'),
  handwritten: HANDWRITTEN_COLLAB_TOOLS,
  getKey: (tool) => tool.name,
  insertBefore: {
    delegation_dispatch: 'model_runs',
    delegation_report: 'model_runs',
    delegation_escalate: 'model_runs',
    delegation_action: 'model_runs',
    delegation_list: 'model_runs',
    delegation_ask: 'model_runs',
    delegation_answer: 'model_runs',
    delegation_progress: 'model_runs',
    approval_decide: 'model_runs',
    approval_request: 'model_runs',
    company_tool_add: 'pipeline_list',
    company_overview: 'pipeline_list',
    teammate_send: 'pipeline_list',
    teammate_reply: 'pipeline_list',
    dashboard_card_upsert: 'pipeline_list',
    shared_memory_read: 'draft_email',
    shared_memory_write: 'draft_email',
    im_send_file: 'draft_email',
    draft_email: 'code_task_start',
    workspace_list: 'code_task_start',
    artifact_inspect: 'automation_create',
    a2a_list_peers: 'automation_create',
    a2a_delegate: 'automation_create',
    subordinate_inspect: 'automation_create',
    subordinate_write: 'automation_create',
    governance_matrix: 'automation_create',
    run_result: 'automation_create'
  }
})

/** Selects role- and mode-scoped native collaboration tools for a bot-home or workspace-bound persona session. */
export function selectDirectCollabToolsForSession(
  input: Parameters<typeof selectDirectCollabTools>[1]
): readonly ModelFabricIrTool[] {
  return selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, input)
}
