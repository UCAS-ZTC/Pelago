// The quiet line above the message box after a secret was taken out of its text, and what it says when that failed.
import type { Translate } from '@/i18n/use-translate'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import type { KeptSecretsState } from './native-chat-kept-secrets-state'

export function nativeChatKeptSecretsNotice(
  state: KeptSecretsState,
  t: Translate,
  act: {
    undo: () => void
    dismiss: () => void
    pasteAgain: (text: string) => void
    pasteAsIs: (text: string) => void
    sendAgain: (asIs: boolean) => void
  }
): NativeChatComposerNotice | null {
  const { failed } = state
  if (failed?.at === 'paste') {
    return {
      key: 'kept-secrets',
      kind: 'error',
      text: t(
        'pelago.keptSecret.pasteFailed',
        'The password in this text could not be stored safely, so the text is not in the box yet.'
      ),
      action: {
        label: t('pelago.keptSecret.tryAgain', 'Try again'),
        onClick: () => act.pasteAgain(failed.text)
      },
      otherAction: {
        label: t('pelago.keptSecret.pasteAsIs', 'Put it in as it is'),
        onClick: () => act.pasteAsIs(failed.text)
      },
      onDismiss: act.dismiss
    }
  }
  if (failed) {
    return {
      key: 'kept-secrets',
      kind: 'error',
      text: t(
        'pelago.keptSecret.sendFailed',
        'The password in this message could not be stored safely, so the message was not sent.'
      ),
      action: {
        label: t('pelago.keptSecret.tryAgain', 'Try again'),
        onClick: () => act.sendAgain(false)
      },
      otherAction: {
        label: t('pelago.keptSecret.sendAsIs', 'Send it as it is'),
        onClick: () => act.sendAgain(true)
      },
      onDismiss: act.dismiss
    }
  }
  if (state.dismissed || (state.kept.length === 0 && state.longPastes.length === 0)) {
    return null
  }
  return {
    key: 'kept-secrets',
    kind: 'kept',
    text: t(
      'pelago.keptSecret.kept',
      'The password is stored safely. The employee only sees a code.'
    ),
    action: { label: t('pelago.keptSecret.undo', 'Undo, send it as it is'), onClick: act.undo },
    onDismiss: act.dismiss
  }
}
