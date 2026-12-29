// Shared notice copy and action wiring for kept-secrets banners across every input box.
import type { Translate } from '@/i18n/use-translate'
import type { KeptSecretsState } from './kept-secrets-state'

export type KeptSecretsNoticeAction = {
  label: string
  onClick: () => void
}

export type KeptSecretsNotice = {
  key: 'kept-secrets'
  kind: 'kept' | 'error'
  text: string
  action: KeptSecretsNoticeAction
  otherAction?: KeptSecretsNoticeAction
  onDismiss: () => void
}

export function buildKeptSecretsNotice(
  state: KeptSecretsState,
  t: Translate,
  act: {
    undo: () => void
    dismiss: () => void
    pasteAgain: (text: string, asIs: boolean) => void
    sendAgain: (asIs: boolean) => void
  }
): KeptSecretsNotice | null {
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
        onClick: () => act.pasteAgain(failed.text, false)
      },
      otherAction: {
        label: t('pelago.keptSecret.pasteAsIs', 'Put it in as it is'),
        onClick: () => act.pasteAgain(failed.text, true)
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
