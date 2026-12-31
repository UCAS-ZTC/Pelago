// Pure-data shared card types safe for renderer, mobile, CLI, and main without importing `src/main`.
import type { NativeChatToolCategory } from '../native-chat/tools/native-chat-tool-icon'
import type { nativeChatToolInputText } from '../native-chat/tools/native-chat-tool-input-text'
import type { NativeChatToolRowVerb } from '../native-chat/tools/native-chat-tool-line-label'
import type { PelagoApprovalRequestKind } from '../ztc-bots/pelago-approval-request-kind'

export type PelagoToolTextInputKey = Parameters<typeof nativeChatToolInputText>[1]

export type PelagoToolWordsSpec = {
  readonly key: string
  readonly defaultValue: string
}

export type PelagoToolApprovalSpec = {
  readonly kind: PelagoApprovalRequestKind
  readonly askCopy: string
  readonly effectCopy: string
}

export type PelagoToolLineLabelVerbs = {
  readonly running: NativeChatToolRowVerb
  readonly completed: NativeChatToolRowVerb
  readonly failed: NativeChatToolRowVerb
}

export type PelagoToolLineLabelSpec =
  | { readonly kind: 'category_default' }
  | {
      readonly kind: 'vault_http'
      readonly urlKey: PelagoToolTextInputKey
      readonly refKey: PelagoToolTextInputKey
      readonly methodKey: PelagoToolTextInputKey
      readonly uploadFilesKey: string
      readonly saveToKey: string
      readonly verbs: PelagoToolLineLabelVerbs
    }
  | {
      readonly kind: 'server_command'
      readonly serverKey: PelagoToolTextInputKey
      readonly commandKey: PelagoToolTextInputKey
      readonly verbs: PelagoToolLineLabelVerbs
    }

export type PelagoToolDisplaySpec = {
  readonly iconCategory: NativeChatToolCategory
  readonly activityName: string | null
  readonly toolWords: PelagoToolWordsSpec | null
  readonly lineLabel: PelagoToolLineLabelSpec
}

export type PelagoToolSharedCard = {
  readonly name: string
  readonly command: string | null
  readonly employeeTool: boolean
  readonly approval: PelagoToolApprovalSpec | null
  readonly display: PelagoToolDisplaySpec
}
