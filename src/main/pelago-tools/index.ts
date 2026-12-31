// Main-process Pelago tool-card registry and pure table generators (zero runtime dependency on executors).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { PelagoCliCommandTier } from '../pelago-direct/pelago-cli-command-tiers'
import type { DirectToolDescriptor } from '../pelago-direct/pelago-direct-tool-descriptors'
import { CREATE_DOCUMENT_CARD } from './cards/create_document'
import { DELEGATION_DISPATCH_CARD } from './cards/delegation_dispatch'
import { SERVER_RUN_CARD } from './cards/server_run'
import { VAULT_HTTP_REQUEST_CARD } from './cards/vault_http_request'
import { WEB_SEARCH_CARD } from './cards/web_search'
import type { PelagoToolCard, PelagoToolGroup } from './tool-card-types'

export type {
  PelagoToolBackgroundLabelMode,
  PelagoToolCard,
  PelagoToolDelegationActivitySpec,
  PelagoToolFromFileSpec,
  PelagoToolGroup,
  PelagoToolTrilingualWords
} from './tool-card-types'

export const TOOL_CARDS = [
  CREATE_DOCUMENT_CARD,
  WEB_SEARCH_CARD,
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
    if (card.command !== null && card.cliTier !== null) {
      out.push([card.command, card.cliTier])
    }
  }
  return out
}

export function cardPromotableToolNames(): readonly string[] {
  return TOOL_CARDS.filter((card) => card.backgroundPromotion.promotable).map((card) => card.name)
}
