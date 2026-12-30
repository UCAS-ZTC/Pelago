// Adapts the shared kept-secrets notice model to NativeChatComposerNotice.
import type { Translate } from '@/i18n/use-translate'
import { buildKeptSecretsNotice } from '@/lib/kept-secrets/kept-secrets-notice'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import type { KeptSecretsState } from './native-chat-kept-secrets-state'

export function nativeChatKeptSecretsNotice(
  state: KeptSecretsState,
  t: Translate,
  act: {
    undo: () => void
    dismiss: () => void
    pasteAgain: (text: string, asIs: boolean) => void
    sendAgain: (asIs: boolean) => void
  }
): NativeChatComposerNotice | null {
  return buildKeptSecretsNotice(state, t, act)
}
