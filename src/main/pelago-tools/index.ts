// Main-process Pelago tool-card registry and pure table generators (zero runtime dependency on executors).
import { mergeOrderedItems } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { PelagoCliCommandTier } from '../pelago-direct/pelago-cli-command-tiers'
import type { DirectToolDescriptor } from '../pelago-direct/pelago-direct-tool-descriptors'
import { BROWSER_CLICK_CARD } from './cards/browser_click'
import { BROWSER_OPEN_CARD } from './cards/browser_open'
import { BROWSER_SCREENSHOT_CARD } from './cards/browser_screenshot'
import { BROWSER_SCROLL_CARD } from './cards/browser_scroll'
import { BROWSER_SNAPSHOT_CARD } from './cards/browser_snapshot'
import { BROWSER_TYPE_CARD } from './cards/browser_type'
import { CREATE_DOCUMENT_CARD } from './cards/create_document'
import { CREATE_SPREADSHEET_CARD } from './cards/create_spreadsheet'
import { DELEGATION_DISPATCH_CARD } from './cards/delegation_dispatch'
import { DRAFT_EMAIL_CARD } from './cards/draft_email'
import { EDIT_DOCUMENT_CARD } from './cards/edit_document'
import { EDIT_PRESENTATION_CARD } from './cards/edit_presentation'
import { EDIT_SPREADSHEET_CARD } from './cards/edit_spreadsheet'
import { GENERATE_PRESENTATION_CARD } from './cards/generate_presentation'
import { READ_FILE_CARD } from './cards/read_file'
import { RESOLVE_REFERENCE_CARD } from './cards/resolve_reference'
import { SERVER_RUN_CARD } from './cards/server_run'
import { UNDO_FILE_CHANGE_CARD } from './cards/undo_file_change'
import { VAULT_HTTP_REQUEST_CARD } from './cards/vault_http_request'
import { VERIFY_PRESENTATION_CARD } from './cards/verify_presentation'
import { WEB_FETCH_CARD } from './cards/web_fetch'
import { WEB_SEARCH_CARD } from './cards/web_search'
import type { PelagoToolCard, PelagoToolGroup } from './tool-card-types'

export type {
  PelagoToolBackgroundLabelMode,
  PelagoToolCard,
  PelagoToolCliTierSpec,
  PelagoToolDelegationActivitySpec,
  PelagoToolFromFileSpec,
  PelagoToolGroup,
  PelagoToolTrilingualWords
} from './tool-card-types'

export const TOOL_CARDS = [
  READ_FILE_CARD,
  CREATE_DOCUMENT_CARD,
  EDIT_DOCUMENT_CARD,
  CREATE_SPREADSHEET_CARD,
  EDIT_SPREADSHEET_CARD,
  GENERATE_PRESENTATION_CARD,
  EDIT_PRESENTATION_CARD,
  VERIFY_PRESENTATION_CARD,
  UNDO_FILE_CHANGE_CARD,
  DRAFT_EMAIL_CARD,
  WEB_SEARCH_CARD,
  WEB_FETCH_CARD,
  BROWSER_OPEN_CARD,
  BROWSER_SNAPSHOT_CARD,
  BROWSER_CLICK_CARD,
  BROWSER_TYPE_CARD,
  BROWSER_SCROLL_CARD,
  BROWSER_SCREENSHOT_CARD,
  RESOLVE_REFERENCE_CARD,
  VAULT_HTTP_REQUEST_CARD,
  SERVER_RUN_CARD,
  DELEGATION_DISPATCH_CARD
] as const

export type CardToolName = (typeof TOOL_CARDS)[number]['name']

export type CardToolNameInGroup<G extends PelagoToolGroup> = Extract<
  (typeof TOOL_CARDS)[number],
  { readonly group: G }
>['name']

export const TOOL_CARD_BY_NAME: ReadonlyMap<string, PelagoToolCard> = new Map(
  TOOL_CARDS.map((card) => [card.name, card])
)

export const TOOL_CARD_NAMES: ReadonlySet<string> = new Set(TOOL_CARDS.map((card) => card.name))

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
