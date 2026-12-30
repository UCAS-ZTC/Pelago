// Changes the text of the message box through its editor, so the chips and pictures around a secret stay.
import { secretsOf } from '@/lib/kept-secrets/kept-secret-mark'
import { findSecretsInAnyLength as findSecrets } from '@/lib/kept-secrets/find-secrets-in-any-length'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import { NATIVE_CHAT_PASTED_TEXT_TOKEN } from '../paste/native-chat-pasted-text-reference'
import type { KeptInDraft, KeptSecretsState } from './native-chat-kept-secrets-state'

export const pastedTextTokens = (text: string): string[] =>
  text.split(NATIVE_CHAT_PASTED_TEXT_TOKEN).filter((_, index) => index % 2 === 1)

function replaceAt(input: NativeChatComposerInput, from: number, to: number, text: string): void {
  input.setSelectionRange(from, to)
  input.insertText?.(text)
}

/** False when a secret still stands in the box afterwards. */
export function putCodesIn(
  input: NativeChatComposerInput,
  marks: ReadonlyMap<string, KeptInDraft>,
  asIs: ReadonlySet<string>
): boolean {
  const before = input.value
  const { parts } = findSecrets(before)
  const words = parts.map((part) => (typeof part === 'string' ? part : part.value))
  const codes = parts.map((part) =>
    typeof part === 'string' ? part : (marks.get(part.value)?.mark ?? part.value)
  )
  if (words.join('') === before) {
    let end = before.length
    for (let index = parts.length - 1; index >= 0; index--) {
      const start = end - (words[index]?.length ?? 0)
      if (codes[index] !== words[index]) {
        replaceAt(input, start, end, codes[index] ?? '')
      }
      end = start
    }
  } else {
    // A text that was read decoded: no part of it stands in the box as such.
    replaceAt(input, 0, before.length, codes.join(''))
  }
  return secretsOf(findSecrets(input.value), asIs).length === 0
}

export function putSecretsBack(
  input: NativeChatComposerInput,
  state: Pick<KeptSecretsState, 'kept' | 'longPastes'>,
  insertPaste: (text: string) => boolean
): void {
  for (const { mark, value } of state.kept) {
    for (let at = input.value.lastIndexOf(mark); at !== -1; ) {
      replaceAt(input, at, at + mark.length, value)
      at = at === 0 ? -1 : input.value.lastIndexOf(mark, at - 1)
    }
  }
  for (const { token, raw } of state.longPastes) {
    const at = input.value.indexOf(token)
    if (at !== -1) {
      input.setSelectionRange(at, at + token.length)
      insertPaste(raw)
    }
  }
}
