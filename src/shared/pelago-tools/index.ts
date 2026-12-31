// Shared tool-card registry (window/CLI/mobile/main safe; zero `src/main` imports).
import type { NativeChatToolCategory } from '../native-chat/tools/native-chat-tool-icon'
import type { PelagoApprovalRequestKind } from '../ztc-bots/pelago-approval-request-kind'
import { CREATE_DOCUMENT_SHARED_CARD } from './cards/create_document'
import { DELEGATION_DISPATCH_SHARED_CARD } from './cards/delegation_dispatch'
import { SERVER_RUN_SHARED_CARD } from './cards/server_run'
import { VAULT_HTTP_REQUEST_SHARED_CARD } from './cards/vault_http_request'
import { WEB_SEARCH_SHARED_CARD } from './cards/web_search'
import type { PelagoToolSharedCard, PelagoToolWordsSpec } from './tool-card-types'

export {
  assertNoCardTableOverlap,
  mergeOrderedEntries,
  mergeOrderedItems,
  mergeOrderedNames,
  mergeOrderedRecord
} from './merge-tool-table'
export type {
  PelagoToolApprovalSpec,
  PelagoToolDisplaySpec,
  PelagoToolLineLabelSpec,
  PelagoToolLineLabelVerbs,
  PelagoToolSharedCard,
  PelagoToolWordsSpec
} from './tool-card-types'

export const SHARED_TOOL_CARDS = [
  CREATE_DOCUMENT_SHARED_CARD,
  WEB_SEARCH_SHARED_CARD,
  VAULT_HTTP_REQUEST_SHARED_CARD,
  SERVER_RUN_SHARED_CARD,
  DELEGATION_DISPATCH_SHARED_CARD
] as const

export type SharedCardToolName = (typeof SHARED_TOOL_CARDS)[number]['name']

export type SharedCardEmployeeToolName = Extract<
  (typeof SHARED_TOOL_CARDS)[number],
  { readonly employeeTool: true }
>['name']

export type SharedCardApprovalKind = NonNullable<
  (typeof SHARED_TOOL_CARDS)[number]['approval']
>['kind']

export const SHARED_TOOL_CARD_BY_NAME: ReadonlyMap<string, PelagoToolSharedCard> = new Map(
  SHARED_TOOL_CARDS.map((card) => [card.name, card])
)

export const SHARED_TOOL_CARD_NAMES: ReadonlySet<string> = new Set(
  SHARED_TOOL_CARDS.map((card) => card.name)
)

export const SHARED_CARD_EMPLOYEE_TOOL_NAMES: readonly SharedCardEmployeeToolName[] =
  SHARED_TOOL_CARDS.filter(
    (card): card is Extract<(typeof SHARED_TOOL_CARDS)[number], { readonly employeeTool: true }> =>
      card.employeeTool === true
  ).map((card) => card.name)

export function cardNativeToolCommandEntries(): readonly (readonly [string, string])[] {
  const out: (readonly [string, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.command !== null) {
      out.push([card.name, card.command])
    }
  }
  return out
}

export function cardIconCategoryEntries(): readonly (readonly [string, NativeChatToolCategory])[] {
  return SHARED_TOOL_CARDS.map((card) => [card.name, card.display.iconCategory])
}

export function cardActivityNameEntries(): readonly (readonly [string, string])[] {
  const out: (readonly [string, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.display.activityName !== null) {
      out.push([card.name, card.display.activityName])
    }
  }
  return out
}

export function cardToolWordEntries(): readonly (readonly [string, PelagoToolWordsSpec])[] {
  const out: (readonly [string, PelagoToolWordsSpec])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.display.toolWords !== null) {
      out.push([card.name, card.display.toolWords])
    }
  }
  return out
}

export function cardApprovalAskEntries(): readonly (readonly [PelagoApprovalRequestKind, string])[] {
  const out: (readonly [PelagoApprovalRequestKind, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.approval !== null) {
      out.push([card.approval.kind, card.approval.askCopy])
    }
  }
  return out
}

export function cardApprovalEffectEntries(): readonly (readonly [
  PelagoApprovalRequestKind,
  string
])[] {
  const out: (readonly [PelagoApprovalRequestKind, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.approval !== null) {
      out.push([card.approval.kind, card.approval.effectCopy])
    }
  }
  return out
}
