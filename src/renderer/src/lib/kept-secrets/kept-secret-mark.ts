// The sign that stands in a text where a password or key was: a word people read, and the code employees work with.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoSecretFind } from '../../../../shared/ztc-bots/pelago-secret-find'
import type { PelagoKeptSecretKind } from '../../../../shared/ztc-bots/pelago-company-tool'

const MARK = /\u3014([^\u3014\u3015\s][^\u3014\u3015\n]{0,30}) (k\d[0-9a-z]{6})\u3015/g
const REF = /^k\d[0-9a-z]{6}$/

export type KeptSecretMark = { word: string; ref: string; text: string }

export function keptSecretWord(kind: PelagoKeptSecretKind, t: Translate): string {
  switch (kind) {
    case 'password':
      return t('pelago.keptSecret.password', 'Password')
    case 'key':
      return t('pelago.keptSecret.key', 'Key')
    case 'private_key':
      return t('pelago.keptSecret.privateKey', 'Private key')
  }
}

export function keptSecretMark(word: string, ref: string): string {
  return `\u3014${word} ${ref}\u3015`
}

/** Plain text and signs, in order. */
export function splitKeptSecretMarks(text: string): (string | KeptSecretMark)[] {
  const pieces: (string | KeptSecretMark)[] = []
  let end = 0
  for (const match of text.matchAll(MARK)) {
    if (match.index > end) {
      pieces.push(text.slice(end, match.index))
    }
    pieces.push({ word: match[1] ?? '', ref: match[2] ?? '', text: match[0] })
    end = match.index + match[0].length
  }
  if (end < text.length) {
    pieces.push(text.slice(end))
  }
  return pieces
}

export type FoundSecret = { kind: PelagoKeptSecretKind; value: string }

/** Each secret once, in order; a code that already stands in the text is none. */
export function secretsOf(find: PelagoSecretFind, except?: ReadonlySet<string>): FoundSecret[] {
  const byValue = new Map<string, FoundSecret>()
  for (const part of find.parts) {
    if (
      typeof part !== 'string' &&
      !REF.test(part.value.trim()) &&
      !except?.has(part.value) &&
      !byValue.has(part.value)
    ) {
      byValue.set(part.value, { kind: part.kind, value: part.value })
    }
  }
  return [...byValue.values()]
}

/** The text with `replace` in place of each secret it answers for. */
export function textWithoutSecrets(
  find: PelagoSecretFind,
  replace: (secret: FoundSecret) => string | undefined
): string {
  return find.parts
    .map((part) => (typeof part === 'string' ? part : (replace(part) ?? part.value)))
    .join('')
}
