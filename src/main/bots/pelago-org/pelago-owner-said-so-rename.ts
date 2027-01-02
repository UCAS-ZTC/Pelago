// Whether the owner's own words order a file to be renamed. Nothing is lost by it, so the order may be worded freely;
// the file has to be named in full, and a new name the owner gave has to be the one the command gives.
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import { extname } from 'node:path'
import { textMentionsToken } from './pelago-owner-said-so-clauses'

/** File names without their folder. */
export type OwnerRename = { from: string; to: string }

// gai ming | geng ming | ming ming | gai ge ming | huan ge ming | ming zi gai/huan
const RENAMES =
  '\\u6539\\u540d|\\u66f4\\u540d|\\u547d\\u540d|(?:\\u6539|\\u63db|\\u6362)[\\u4e2a\\u500b\\u4e00\\u4e0b\\u4e86\\u65b0]{0,3}\\u540d|\\u540d\\u5b57?[\\u90fd\\u4e5f]?(?:\\u6539|\\u63db|\\u6362)|\\brenam(?:e|ing)\\b'
const RENAMES_RE = new RegExp(RENAMES, 'i')
// gai cheng | gai wei | gai jiao | gai zuo | huan cheng | bian cheng | yi dao | arrows
const TURNS_INTO_RE =
  /\u6539\u6210|\u6539\u4e3a|\u6539\u70ba|\u6539\u53eb|\u6539\u4f5c|\u6362\u6210|\u63db\u6210|\u53d8\u6210|\u8b8a\u6210|\u79fb\u5230|->|=>|\u2192|\b(?:mv|move|change|call)\b/i
/** A new name follows: jiao | wei | cheng | zuo | dao, to, as. */
const GIVES_NAME_RE = new RegExp(
  `(?:${RENAMES})\\s*[\\u53eb\\u4e3a\\u70ba\\u6210\\u4f5c\\u5230]|(?:${RENAMES}).*\\b(?:to|as)\\b`,
  'i'
)
// bu | bie | wu, before "rename" or "touch"
const NOT_RE = new RegExp(
  `(?:\\u4e0d|\\u522b|\\u5225|\\u52ff|\\b(?:not|never|without|don'?t)\\b)[^\\n\\u3002\\uff0c,.;\\uff1b]{0,12}(?:${RENAMES}|\\u52a8|\\u52d5|\\btouch)`,
  'i'
)

export const holdsBackRename = (text: string): boolean => NOT_RE.test(text)

const withoutEnding = (name: string): string => name.slice(0, name.length - extname(name).length)

const isNamedIn = (clause: string, name: string): boolean => textMentionsToken(clause, name)

function orders(clause: string, { from, to }: OwnerRename): boolean {
  if (!isNamedIn(clause, from)) {
    return false
  }
  const rest = clause.slice(clause.toLowerCase().indexOf(from.toLowerCase()) + from.length)
  return isNamedIn(rest, to) || isNamedIn(rest, withoutEnding(to))
    ? RENAMES_RE.test(clause) || TURNS_INTO_RE.test(clause)
    : RENAMES_RE.test(clause) && !GIVES_NAME_RE.test(clause)
}

export const ownerNamedRenames = (clauses: readonly string[], renames: readonly OwnerRename[]): boolean =>
  renames.every((rename) => clauses.some((clause) => orders(clause, rename)))
