// Card-generated model-tool exports and group predicates replacing deleted legacy def files.
import { mergeOrderedItems } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  A2A_DELEGATE_CARD,
  A2A_LIST_PEERS_CARD,
  APPROVAL_REQUEST_CARD,
  ARTIFACT_INSPECT_CARD,
  AUTOMATION_CREATE_CARD,
  AUTOMATION_EDIT_CARD,
  AUTOMATION_TRIAL_ACCEPT_CARD,
  CODE_BRANCH_INSPECT_CARD,
  CODE_TASK_START_CARD,
  DASHBOARD_CARD_UPSERT_CARD,
  DELEGATION_ANSWER_CARD,
  DELEGATION_ASK_CARD,
  DELEGATION_PROGRESS_CARD,
  EXTRACT_GROUNDED_CARD,
  GOVERNANCE_MATRIX_CARD,
  MODEL_RUNS_CARD,
  MODEL_STOP_CARD,
  PIPELINE_CREATE_CARD,
  PIPELINE_LIST_CARD,
  PIPELINE_RUN_CARD,
  PIPELINE_RUN_STATUS_CARD,
  READ_FILE_CARD,
  RESOLVE_REFERENCE_CARD,
  RUN_RESULT_CARD,
  SUBORDINATE_INSPECT_CARD,
  SUBORDINATE_WRITE_CARD,
  TEAMMATE_REPLY_CARD,
  TEAMMATE_SEND_CARD,
  TOOL_CARDS,
  UNDO_FILE_CHANGE_CARD,
  WORKSPACE_LIST_CARD,
  type AUTOMATION_EMERGENCY_STOP_CARD,
  type CardToolNameInGroup,
  type RUN_HISTORY_CARD
} from './card-registry'
import type { PelagoToolCard, PelagoToolGroup } from './tool-card-types'

export function cardIrTool(card: PelagoToolCard): ModelFabricIrTool {
  return {
    name: card.name,
    description: card.model.description,
    inputSchema: card.model.inputSchema
  }
}

export function cardIrToolsForGroup(group: PelagoToolGroup): readonly ModelFabricIrTool[] {
  return TOOL_CARDS.filter((card) => card.group === group).map(cardIrTool)
}

export function cardToolNamesForGroup<G extends PelagoToolGroup>(
  group: G
): readonly CardToolNameInGroup<G>[] {
  const out: CardToolNameInGroup<G>[] = []
  for (const card of TOOL_CARDS) {
    if (card.group === group) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrowed by card.group === group.
      out.push(card.name as CardToolNameInGroup<G>)
    }
  }
  return out
}

export const PELAGO_DIRECT_READ_FILE_TOOL: ModelFabricIrTool = cardIrTool(READ_FILE_CARD)
export const PELAGO_DIRECT_EXTRACT_GROUNDED_TOOL: ModelFabricIrTool =
  cardIrTool(EXTRACT_GROUNDED_CARD)
export const PELAGO_DIRECT_UNDO_FILE_TOOL: ModelFabricIrTool = cardIrTool(UNDO_FILE_CHANGE_CARD)
export const PELAGO_DIRECT_REFERENCE_TOOL: ModelFabricIrTool = cardIrTool(RESOLVE_REFERENCE_CARD)
export const PELAGO_DIRECT_APPROVAL_REQUEST_TOOL: ModelFabricIrTool =
  cardIrTool(APPROVAL_REQUEST_CARD)
export const PELAGO_DIRECT_DASHBOARD_CARD_TOOL: ModelFabricIrTool =
  cardIrTool(DASHBOARD_CARD_UPSERT_CARD)
export const PELAGO_DIRECT_RUN_RESULT_TOOL: ModelFabricIrTool = cardIrTool(RUN_RESULT_CARD)
export const PELAGO_DIRECT_WORKSPACE_LIST_TOOL: ModelFabricIrTool = cardIrTool(WORKSPACE_LIST_CARD)
export const PELAGO_DIRECT_ARTIFACT_INSPECT_TOOL: ModelFabricIrTool =
  cardIrTool(ARTIFACT_INSPECT_CARD)
export const PELAGO_DIRECT_MODEL_RUNS_TOOL: ModelFabricIrTool = cardIrTool(MODEL_RUNS_CARD)
export const PELAGO_DIRECT_MODEL_STOP_TOOL: ModelFabricIrTool = cardIrTool(MODEL_STOP_CARD)
export const PELAGO_DIRECT_MODEL_SUBRUN_TOOLS: readonly ModelFabricIrTool[] = [
  PELAGO_DIRECT_MODEL_RUNS_TOOL,
  PELAGO_DIRECT_MODEL_STOP_TOOL
]

export type PelagoDirectOfficeToolName = CardToolNameInGroup<'office'>
export const PELAGO_DIRECT_OFFICE_TOOL_NAMES: readonly PelagoDirectOfficeToolName[] =
  cardToolNamesForGroup('office')
export const PELAGO_DIRECT_OFFICE_TOOLS: readonly ModelFabricIrTool[] =
  cardIrToolsForGroup('office')

export type PelagoDirectPresentationToolName = CardToolNameInGroup<'presentation'>
export const PELAGO_DIRECT_PRESENTATION_TOOL_NAMES: readonly PelagoDirectPresentationToolName[] =
  cardToolNamesForGroup('presentation')
export const PELAGO_DIRECT_PRESENTATION_TOOLS: readonly ModelFabricIrTool[] = mergeOrderedItems({
  tableName: 'PELAGO_DIRECT_PRESENTATION_TOOLS',
  generated: cardIrToolsForGroup('presentation'),
  handwritten: [],
  getKey: (tool) => tool.name,
  insertBefore: { verify_presentation: 'edit_presentation' }
})

export type PelagoDirectWebToolName = CardToolNameInGroup<'web'>
export const PELAGO_DIRECT_WEB_TOOL_NAMES: readonly PelagoDirectWebToolName[] =
  cardToolNamesForGroup('web')
export const PELAGO_DIRECT_WEB_TOOLS: readonly ModelFabricIrTool[] = cardIrToolsForGroup('web')

const PELAGO_DIRECT_WEB_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_WEB_TOOL_NAMES)

export function isPelagoDirectWebToolName(name: string): name is PelagoDirectWebToolName {
  return PELAGO_DIRECT_WEB_TOOL_SET.has(name)
}

export const PELAGO_DIRECT_BROWSER_TOOLS: readonly ModelFabricIrTool[] =
  cardIrToolsForGroup('browser')

export type PelagoDirectServerToolName = CardToolNameInGroup<'server'>
export const PELAGO_DIRECT_SERVER_TOOL_NAMES: readonly PelagoDirectServerToolName[] =
  cardToolNamesForGroup('server')
export const PELAGO_DIRECT_SERVER_TOOLS: readonly ModelFabricIrTool[] =
  cardIrToolsForGroup('server')

const PELAGO_DIRECT_SERVER_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_SERVER_TOOL_NAMES)

export function isServerToolName(name: string): name is PelagoDirectServerToolName {
  return PELAGO_DIRECT_SERVER_TOOL_SET.has(name)
}

export type PelagoDirectVaultToolName = CardToolNameInGroup<'vault'> | PelagoDirectServerToolName
export const PELAGO_DIRECT_VAULT_TOOL_NAMES: readonly PelagoDirectVaultToolName[] = [
  ...cardToolNamesForGroup('vault'),
  ...PELAGO_DIRECT_SERVER_TOOL_NAMES
]
export const PELAGO_DIRECT_VAULT_TOOLS: readonly ModelFabricIrTool[] = [
  ...cardIrToolsForGroup('vault'),
  ...PELAGO_DIRECT_SERVER_TOOLS
]

const PELAGO_DIRECT_VAULT_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_VAULT_TOOL_NAMES)

export function isPelagoDirectVaultToolName(name: string): name is PelagoDirectVaultToolName {
  return PELAGO_DIRECT_VAULT_TOOL_SET.has(name)
}

export function isPelagoDirectVaultProxyToolName(name: string): boolean {
  return name === 'vault_http_request'
}

const A2A_TOOL_CARDS = [A2A_LIST_PEERS_CARD, A2A_DELEGATE_CARD] as const
export type PelagoDirectA2aToolName = (typeof A2A_TOOL_CARDS)[number]['name']
export const PELAGO_DIRECT_A2A_TOOL_NAMES: readonly PelagoDirectA2aToolName[] =
  A2A_TOOL_CARDS.map((card) => card.name)
export const PELAGO_DIRECT_A2A_TOOLS: readonly ModelFabricIrTool[] = A2A_TOOL_CARDS.map(cardIrTool)

const PELAGO_DIRECT_A2A_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_A2A_TOOL_NAMES)

export function isPelagoDirectA2aToolName(name: string): name is PelagoDirectA2aToolName {
  return PELAGO_DIRECT_A2A_TOOL_SET.has(name)
}

const QUESTION_TOOL_CARDS = [
  DELEGATION_ASK_CARD,
  DELEGATION_ANSWER_CARD,
  DELEGATION_PROGRESS_CARD
] as const
export type PelagoDirectQuestionToolName = (typeof QUESTION_TOOL_CARDS)[number]['name']
export const PELAGO_DIRECT_QUESTION_TOOL_NAMES: readonly PelagoDirectQuestionToolName[] =
  QUESTION_TOOL_CARDS.map((card) => card.name)
export const PELAGO_DIRECT_QUESTION_TOOLS: readonly ModelFabricIrTool[] =
  QUESTION_TOOL_CARDS.map(cardIrTool)

const TEAMMATE_TOOL_CARDS = [TEAMMATE_SEND_CARD, TEAMMATE_REPLY_CARD] as const
export const PELAGO_DIRECT_TEAMMATE_TOOLS: readonly ModelFabricIrTool[] =
  TEAMMATE_TOOL_CARDS.map(cardIrTool)

const SUBORDINATE_TOOL_CARDS = [
  SUBORDINATE_INSPECT_CARD,
  SUBORDINATE_WRITE_CARD,
  GOVERNANCE_MATRIX_CARD
] as const
export type PelagoDirectSubordinateToolName = (typeof SUBORDINATE_TOOL_CARDS)[number]['name']
export const PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES: readonly PelagoDirectSubordinateToolName[] =
  SUBORDINATE_TOOL_CARDS.map((card) => card.name)
export const PELAGO_DIRECT_SUBORDINATE_TOOLS: readonly ModelFabricIrTool[] =
  SUBORDINATE_TOOL_CARDS.map(cardIrTool)

const PELAGO_DIRECT_SUBORDINATE_TOOL_SET: ReadonlySet<string> = new Set(
  PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES
)

export function isPelagoDirectSubordinateToolName(
  name: string
): name is PelagoDirectSubordinateToolName {
  return PELAGO_DIRECT_SUBORDINATE_TOOL_SET.has(name)
}

const PIPELINE_TOOL_CARDS = [
  PIPELINE_LIST_CARD,
  PIPELINE_CREATE_CARD,
  PIPELINE_RUN_CARD,
  PIPELINE_RUN_STATUS_CARD
] as const
export const PELAGO_DIRECT_PIPELINE_TOOLS: readonly ModelFabricIrTool[] =
  PIPELINE_TOOL_CARDS.map(cardIrTool)

const DEV_AND_ARTIFACT_TOOL_CARDS = [
  WORKSPACE_LIST_CARD,
  CODE_TASK_START_CARD,
  CODE_BRANCH_INSPECT_CARD,
  ARTIFACT_INSPECT_CARD
] as const
export type PelagoDirectDevAndArtifactToolName =
  (typeof DEV_AND_ARTIFACT_TOOL_CARDS)[number]['name']
export const PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES: readonly PelagoDirectDevAndArtifactToolName[] =
  DEV_AND_ARTIFACT_TOOL_CARDS.map((card) => card.name)
export const PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS: readonly ModelFabricIrTool[] =
  DEV_AND_ARTIFACT_TOOL_CARDS.map(cardIrTool)

const PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_SET: ReadonlySet<string> = new Set(
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES
)

export function isPelagoDirectDevAndArtifactToolName(
  name: string
): name is PelagoDirectDevAndArtifactToolName {
  return PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_SET.has(name)
}

const AUTOMATION_MANAGE_TOOL_CARDS = [
  AUTOMATION_CREATE_CARD,
  AUTOMATION_EDIT_CARD,
  AUTOMATION_TRIAL_ACCEPT_CARD
] as const
export type PelagoDirectAutomationManageToolName =
  (typeof AUTOMATION_MANAGE_TOOL_CARDS)[number]['name']
export const PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES: readonly PelagoDirectAutomationManageToolName[] =
  AUTOMATION_MANAGE_TOOL_CARDS.map((card) => card.name)
export const PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS: readonly ModelFabricIrTool[] =
  AUTOMATION_MANAGE_TOOL_CARDS.map(cardIrTool)

export type PelagoDirectRunsToolName =
  | typeof RUN_HISTORY_CARD.name
  | typeof AUTOMATION_EMERGENCY_STOP_CARD.name
