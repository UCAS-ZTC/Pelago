// Whether the owner's own words order exactly this command: "run `terraform plan`". The clause holds the verb, the whole
// command and small words, and nothing else; anything more and they are asked. ASCII only, for the server bundle.
import { escapeRegex } from './pelago-owner-said-so-clauses'

const RUN = '(?:\\u8fd0\\u884c|\\u57f7\\u884c|\\u6267\\u884c|\\u8dd1\\u4e00\\u4e0b|\\u8dd1|\\u7528\\u4e00\\u4e0b|\\b(?:run|execute|do)\\b)'
const LEAD = '(?:\\u8bf7|\\u8acb|\\u9ebb\\u70e6|\\u9ebb\\u7169|\\u5e2e\\u6211|\\u5e6b\\u6211|\\u4f60|\\u76f4\\u63a5|\\u73b0\\u5728|\\u73fe\\u5728|\\u5148|\\u5c31|\\b(?:please|now|just|then|first|go\\s+ahead\\s+and)\\b)'
const TAIL = '(?:\\u4e00\\u4e0b|\\u5427|\\u5c31\\u884c|\\u5373\\u53ef|\\b(?:please|now|for\\s+me)\\b)'
const NOT_RE = /(?:\u4e0d\u8981|\u522b|\u5225|\u4e0d\u7528|\u5148\u522b|\u5148\u5225|\u4e0d\u51c6|\u52ff|\b(?:don'?t|do\s+not|never|without|not)\b)[^\n]{0,12}(?:\u8fd0\u884c|\u57f7\u884c|\u6267\u884c|\u8dd1\u4e00\u4e0b|\u8dd1|\u7528\u4e00\u4e0b|\brun|\bexecut|\bdo\b)/i

/** Null: this message takes it back, and nothing said before it counts any more. */
export function ownerNamedCommand(text: string, commandLine: string): boolean | null {
  if (NOT_RE.test(text)) {
    return null
  }
  const order = new RegExp(
    `^(?:\\s*${LEAD})*\\s*${RUN}\\s*["'\\x60]?\\s*${escapeRegex(commandLine)}\\s*["'\\x60]?(?:\\s*${TAIL})*\\s*$`,
    'i'
  )
  return text
    .replace(/\s+/g, (gap) => (gap.includes('\n') ? '\n' : ' '))
    .split(/[\n;!\u3002\uff0c\uff1b\uff01\u3001]|[.,](?=\s|$)|\s+and\s+(?=tell|then|let|show|report)/i)
    .some((clause) => order.test(clause))
}
