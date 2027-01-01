// When the owner tells an employee to forget something, that employee's suggestions about it go too:
// they were made earlier and would keep the matter on Home.
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { BotLookAroundStore } from './bot-look-around-store'
import { resolve, upNextItems } from './bot-look-around-state'

// "Forget it", never "don't forget it" or "I forgot it". Escaped: this file reaches the ASCII-only server bundle.
// 忘掉, 忘了/忘记 before 吧 它 这 那 or the end, and 别/不要/不用/不必 (再) 提/记; traditional forms beside them.
const FORGET = new RegExp(
  [
    '(?<![\\u6211\\u4e0d\\u522b\\u5225\\u6ca1\\u6c92\\u8981\\u80fd\\u4f1a\\u6703])\\u5fd8(?:\\u6389|(?:\\u4e86|\\u8bb0|\\u8a18)(?=\\u5427|\\u5b83|\\u8fd9|\\u9019|\\u90a3|[\\uff0c\\u3002\\uff01!,.\\s]|$))',
    '(?:\\u522b|\\u5225|\\u4e0d\\u8981|\\u4e0d\\u7528|\\u4e0d\\u5fc5)\\u518d?(?:\\u63d0(?!\\u9192)|\\u8bb0|\\u8a18)',
    "(?<!don['\\u2019]?t |not |never |i )\\bforget\\b(?! to\\b)",
    '\\b(?:stop|no more) (?:mentioning|suggesting|reminding)\\b'
  ].join('|'),
  'iu'
)
const CJK = /[\u3400-\u9fff]/u
const TOKENS = /[\u3400-\u9fff]+|[\p{L}\p{N}]+/gu
const SHARED_AT_LEAST = 3
const SHARED_SHARE = 0.5

/** Pairs of neighbouring Chinese characters, and whole words of other scripts. */
function pieces(text: string): Set<string> {
  const found = new Set<string>()
  for (const [token] of text.toLowerCase().matchAll(TOKENS)) {
    if (!CJK.test(token)) {
      if (token.length > 3) {
        found.add(token)
      }
      continue
    }
    for (let at = 0; at + 1 < token.length; at += 1) {
      found.add(token.slice(at, at + 2))
    }
  }
  return found
}

/** Whether these words ask to forget the matter a suggestion is about. */
export function asksToForgetSuggestion(
  words: string,
  suggestion: { title: string; why: string }
): boolean {
  if (!FORGET.test(words)) {
    return false
  }
  const said = pieces(words.replace(new RegExp(FORGET.source, 'giu'), ' '))
  const covers = (of: Set<string>, by: Set<string>): boolean => {
    const shared = [...of].filter((piece) => by.has(piece)).length
    return shared >= SHARED_AT_LEAST && shared >= of.size * SHARED_SHARE
  }
  const title = pieces(suggestion.title)
  return covers(title, said) || covers(said, new Set([...title, ...pieces(suggestion.why)]))
}

/** Dismisses the employee's open suggestions about what the owner just asked them to forget. */
export function dismissForgottenSuggestions(
  store: Pick<BotLookAroundStore, 'update'>,
  botId: string,
  message: Pick<
    AgentJournalMessageItem,
    | 'role'
    | 'from'
    | 'origin'
    | 'asker'
    | 'memorySource'
    | 'automationRun'
    | 'triggeredBy'
    | 'typedBy'
    | 'blocks'
  >,
  now: number
): void {
  if (
    message.role !== 'user' ||
    message.from !== undefined ||
    message.origin !== undefined ||
    message.asker !== undefined ||
    message.memorySource !== undefined ||
    message.automationRun !== undefined ||
    message.triggeredBy !== undefined ||
    message.typedBy?.by === 'agent' ||
    (message.typedBy?.by === 'device' && message.typedBy.own !== true)
  ) {
    return
  }
  const words = message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .slice(0, 4_000)
  if (!FORGET.test(words)) {
    return
  }
  store.update(botId, (state) => ({
    state: upNextItems(state, now)
      .filter((item) => asksToForgetSuggestion(words, item))
      .reduce((held, item) => resolve(held, item.id, 'dismissed', now).state, state),
    result: undefined
  }))
}
