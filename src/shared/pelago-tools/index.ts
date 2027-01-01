// Shared tool-card registry and pure generators (window/CLI/mobile/main safe; zero `src/main` imports).
import type { NativeChatToolCategory } from '../native-chat/tools/native-chat-tool-icon'
import type { PelagoApprovalRequestKind } from '../ztc-bots/pelago-approval-request-kind'
import {
  SHARED_TOOL_CARD_BY_NAME,
  SHARED_TOOL_CARD_NAMES,
  SHARED_TOOL_CARDS,
  type SharedCardApprovalKind,
  type SharedCardBrowserToolName,
  type SharedCardEmployeeToolName,
  type SharedCardToolName
} from './card-registry'
import type { PelagoToolWordsSpec } from './tool-card-types'

export {
  SHARED_TOOL_CARD_BY_NAME,
  SHARED_TOOL_CARD_NAMES,
  SHARED_TOOL_CARDS,
  type SharedCardApprovalKind,
  type SharedCardBrowserToolName,
  type SharedCardEmployeeToolName,
  type SharedCardToolName
}
export {
  assertNoCardTableOverlap,
  mergeOrderedEntries,
  mergeOrderedItems,
  mergeOrderedNames,
  mergeOrderedRecord
} from './merge-tool-table'
export { SHARED_APPROVAL_SPECS } from './shared-approval-specs'
export type {
  PelagoToolApprovalSpec,
  PelagoToolDisplaySpec,
  PelagoToolLineLabelSpec,
  PelagoToolLineLabelVerbs,
  PelagoToolSharedCard,
  PelagoToolTextInputKey,
  PelagoToolWordsSpec
} from './tool-card-types'

export const SHARED_CARD_EMPLOYEE_TOOL_NAMES: readonly SharedCardEmployeeToolName[] =
  SHARED_TOOL_CARDS.filter(
    (card): card is Extract<(typeof SHARED_TOOL_CARDS)[number], { readonly employeeTool: true }> =>
      card.employeeTool === true
  ).map((card) => card.name)

export const SHARED_CARD_BROWSER_TOOL_NAMES: readonly SharedCardBrowserToolName[] =
  SHARED_TOOL_CARDS.filter(
    (
      card
    ): card is Extract<
      (typeof SHARED_TOOL_CARDS)[number],
      { readonly display: { readonly iconCategory: 'browser' } }
    > => card.display.iconCategory === 'browser'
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
  const out: (readonly [string, NativeChatToolCategory])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.display.iconCategory !== null) {
      out.push([card.name, card.display.iconCategory])
    }
  }
  return out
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
