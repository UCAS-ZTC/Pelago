// Main-process Pelago tool-card registry and pure table generators (zero runtime dependency on executors).
import type { PelagoCliCommandTier } from '../pelago-direct/pelago-cli-command-tiers'
import type { DirectToolDescriptor } from '../pelago-direct/pelago-direct-tool-descriptors'
import {
  TOOL_CARD_BY_NAME,
  TOOL_CARD_NAMES,
  TOOL_CARDS,
  type CardToolName,
  type CardToolNameInGroup
} from './card-registry'

export { SERVER_RUN_DEFAULT_SECONDS, SERVER_RUN_MAX_SECONDS } from './cards/server_run'
export {
  cardIrTool,
  cardIrToolsForGroup,
  cardToolNamesForGroup,
  isPelagoDirectA2aToolName,
  isPelagoDirectDevAndArtifactToolName,
  isPelagoDirectSubordinateToolName,
  isPelagoDirectVaultProxyToolName,
  isPelagoDirectVaultToolName,
  isPelagoDirectWebToolName,
  isServerToolName,
  PELAGO_DIRECT_A2A_TOOL_NAMES,
  PELAGO_DIRECT_A2A_TOOLS,
  PELAGO_DIRECT_APPROVAL_REQUEST_TOOL,
  PELAGO_DIRECT_ARTIFACT_INSPECT_TOOL,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS,
  PELAGO_DIRECT_BROWSER_TOOLS,
  PELAGO_DIRECT_DASHBOARD_CARD_TOOL,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
  PELAGO_DIRECT_EXTRACT_GROUNDED_TOOL,
  PELAGO_DIRECT_MODEL_RUNS_TOOL,
  PELAGO_DIRECT_MODEL_STOP_TOOL,
  PELAGO_DIRECT_MODEL_SUBRUN_TOOLS,
  PELAGO_DIRECT_OFFICE_TOOL_NAMES,
  PELAGO_DIRECT_OFFICE_TOOLS,
  PELAGO_DIRECT_PIPELINE_TOOLS,
  PELAGO_DIRECT_PRESENTATION_TOOL_NAMES,
  PELAGO_DIRECT_PRESENTATION_TOOLS,
  PELAGO_DIRECT_QUESTION_TOOL_NAMES,
  PELAGO_DIRECT_QUESTION_TOOLS,
  PELAGO_DIRECT_READ_FILE_TOOL,
  PELAGO_DIRECT_REFERENCE_TOOL,
  PELAGO_DIRECT_RUN_RESULT_TOOL,
  PELAGO_DIRECT_SERVER_TOOL_NAMES,
  PELAGO_DIRECT_SERVER_TOOLS,
  PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES,
  PELAGO_DIRECT_SUBORDINATE_TOOLS,
  PELAGO_DIRECT_TEAMMATE_TOOLS,
  PELAGO_DIRECT_UNDO_FILE_TOOL,
  PELAGO_DIRECT_VAULT_TOOL_NAMES,
  PELAGO_DIRECT_VAULT_TOOLS,
  PELAGO_DIRECT_WEB_TOOL_NAMES,
  PELAGO_DIRECT_WEB_TOOLS,
  PELAGO_DIRECT_WORKSPACE_LIST_TOOL,
  type PelagoDirectA2aToolName,
  type PelagoDirectAutomationManageToolName,
  type PelagoDirectDevAndArtifactToolName,
  type PelagoDirectOfficeToolName,
  type PelagoDirectPresentationToolName,
  type PelagoDirectQuestionToolName,
  type PelagoDirectRunsToolName,
  type PelagoDirectServerToolName,
  type PelagoDirectSubordinateToolName,
  type PelagoDirectVaultToolName,
  type PelagoDirectWebToolName
} from './card-group-exports'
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
