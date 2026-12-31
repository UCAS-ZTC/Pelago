// Main-process Pelago tool-card registry and pure table generators (zero runtime dependency on executors).
import { mergeOrderedItems } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { PelagoCliCommandTier } from '../pelago-direct/pelago-cli-command-tiers'
import type { DirectToolDescriptor } from '../pelago-direct/pelago-direct-tool-descriptors'
import {
  A2A_DELEGATE_CARD,
  A2A_LIST_PEERS_CARD,
  APPROVAL_REQUEST_CARD,
  ARTIFACT_INSPECT_CARD,
  DASHBOARD_CARD_UPSERT_CARD,
  DELEGATION_ANSWER_CARD,
  DELEGATION_ASK_CARD,
  DELEGATION_PROGRESS_CARD,
  GOVERNANCE_MATRIX_CARD,
  READ_FILE_CARD,
  RESOLVE_REFERENCE_CARD,
  RUN_RESULT_CARD,
  SUBORDINATE_INSPECT_CARD,
  SUBORDINATE_WRITE_CARD,
  TEAMMATE_REPLY_CARD,
  TEAMMATE_SEND_CARD,
  TOOL_CARD_BY_NAME,
  TOOL_CARD_NAMES,
  TOOL_CARDS,
  UNDO_FILE_CHANGE_CARD,
  WORKSPACE_LIST_CARD,
  type AUTOMATION_EMERGENCY_STOP_CARD,
  type CardToolName,
  type CardToolNameInGroup,
  type RUN_HISTORY_CARD
} from './card-registry'
import type { PelagoToolCard, PelagoToolGroup } from './tool-card-types'

export { SERVER_RUN_DEFAULT_SECONDS, SERVER_RUN_MAX_SECONDS } from './cards/server_run'
export { TOOL_CARD_BY_NAME, TOOL_CARD_NAMES, TOOL_CARDS, type CardToolName, type CardToolNameInGroup }
export type {
  PelagoToolBackgroundLabelMode,
  PelagoToolCard,
  PelagoToolCliTierSpec,
  PelagoToolDelegationActivitySpec,
  PelagoToolFromFileSpec,
  PelagoToolGroup,
  PelagoToolTrilingualWords
} from './tool-card-types'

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

export type PelagoDirectRunsToolName =
  | typeof RUN_HISTORY_CARD.name
  | typeof AUTOMATION_EMERGENCY_STOP_CARD.name

export function cardDirectToolDescriptors(): readonly DirectToolDescriptor[] {
  return TOOL_CARDS.map((card) => ({
    name: card.name,
    accessKind: card.descriptor.accessKind,
    compactCategory: card.descriptor.compactCategory,
    untrustedOutput: card.descriptor.untrustedOutput,
    ...(card.descriptor.managerOnly ? { managerOnly: true } : {}),
    ...(card.descriptor.readOnlyCollab ? { readOnlyCollab: true } : {})
  }))
}

export function cardCompactCoreToolNames(): readonly string[] {
  return TOOL_CARDS.filter((card) => card.descriptor.compactCategory === 'core').map(
    (card) => card.name
  )
}

export function cardCompactCoreDescriptionEntries(): readonly (readonly [string, string])[] {
  const out: (readonly [string, string])[] = []
  for (const card of TOOL_CARDS) {
    if (card.model.compactDescription !== null) {
      out.push([card.name, card.model.compactDescription])
    }
  }
  return out
}

export function cardCompactKeywordEntries(): readonly (readonly [string, readonly string[]])[] {
  const out: (readonly [string, readonly string[]])[] = []
  for (const card of TOOL_CARDS) {
    if (card.model.searchKeywords.length > 0) {
      out.push([card.name, card.model.searchKeywords])
    }
  }
  return out
}

export function cardToolAliasEntries(): readonly (readonly [string, readonly string[]])[] {
  const out: (readonly [string, readonly string[]])[] = []
  for (const card of TOOL_CARDS) {
    for (const alias of card.aliases.names) {
      out.push([alias, [card.name]])
    }
  }
  return out
}

export function cardNoFuzzyToolTargets(): readonly string[] {
  return TOOL_CARDS.filter((card) => card.aliases.noFuzzyTarget).map((card) => card.name)
}

export function cardCliCommandTierEntries(): readonly (readonly [string, PelagoCliCommandTier])[] {
  const out: (readonly [string, PelagoCliCommandTier])[] = []
  for (const card of TOOL_CARDS) {
    if (card.cliTier === null) {
      continue
    }
    if (typeof card.cliTier === 'string') {
      if (card.command !== null) {
        out.push([card.command, card.cliTier])
      }
    } else {
      out.push([card.cliTier.command, card.cliTier.tier])
    }
  }
  return out
}

export function cardPromotableToolNames(): readonly string[] {
  return TOOL_CARDS.filter((card) => card.backgroundPromotion.promotable).map((card) => card.name)
}
