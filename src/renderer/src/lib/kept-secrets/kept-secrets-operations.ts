// Shared async helpers for keeping secrets as display marks and restoring input caret position.
import type { Translate } from '@/i18n/use-translate'
import type { KeptSecretsClient } from './keep-secrets-client'
import { keptSecretMark, keptSecretWord, type FoundSecret } from './kept-secret-mark'
import type { KeptInDraft } from './kept-secrets-state'

export async function keepSecretsAsMarks(
  secrets: readonly FoundSecret[],
  hosts: readonly string[],
  t: Translate,
  client: KeptSecretsClient
): Promise<Map<string, KeptInDraft> | null> {
  const refs = await client.keep(secrets, hosts)
  if (refs === null) {
    return null
  }
  return new Map<string, KeptInDraft>(
    secrets.map(({ kind, value }) => {
      const ref = refs.get(value) ?? ''
      return [value, { mark: keptSecretMark(keptSecretWord(kind, t), ref), ref, value }]
    })
  )
}

export function scheduleInputCaret(
  inputRef: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null> | undefined,
  canFocus: () => boolean,
  caret: number
): void {
  const run = (): void => {
    const el = inputRef?.current
    if (el && canFocus()) {
      el.focus()
      el.setSelectionRange?.(caret, caret)
    }
  }
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(run)
  } else {
    run()
  }
}
