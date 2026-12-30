// Bundles composer notices, mobile-hold notice, composer hint, and kept-secrets guard to keep NativeChatComposerPane lean.
import type { RefObject } from 'react'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import { useNativeChatComposerHint } from '../composer/controls/native-chat-composer-hint'
import { useNativeChatComposerNotice } from '../composer/controls/use-native-chat-composer-notice'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { useNativeChatMobileHoldNotice } from '../host-access/use-native-chat-mobile-hold-notice'
import { useNativeChatEmployeeHere } from './use-native-chat-employee-here'
import {
  useNativeChatKeptSecrets,
  type NativeChatKeptSecrets
} from './use-native-chat-kept-secrets'

export function useNativeChatComposerProtection(args: {
  terminalTabId: string
  roomIsHere?: boolean
  structuredTransport: NativeChatStructuredComposerTransport | undefined
  targetPtyId: string | null
  canSend: boolean
  draftScopeKey: string
  draft: string
  textareaRef: RefObject<NativeChatComposerInput | null>
  chatNotices?: readonly NativeChatComposerNotice[]
  unavailableHint?: string
}): {
  notices: readonly NativeChatComposerNotice[]
  setNotice: (text: string | null, errorText?: string) => void
  secrets: NativeChatKeptSecrets
  placeholderHint: string | undefined
} {
  const { notices, setNotice } = useNativeChatComposerNotice(
    args.chatNotices,
    useNativeChatMobileHoldNotice(args.structuredTransport ? null : args.targetPtyId, args.canSend),
    args.draftScopeKey
  )
  const secrets = useNativeChatKeptSecrets({
    scopeKey: args.draftScopeKey,
    enabled: useNativeChatEmployeeHere(
      args.terminalTabId,
      args.structuredTransport,
      args.roomIsHere
    ),
    draft: args.draft,
    textareaRef: args.textareaRef
  })
  const hint = useNativeChatComposerHint(args.draftScopeKey, args.draft)
  return { notices, setNotice, secrets, placeholderHint: args.unavailableHint ?? hint }
}
