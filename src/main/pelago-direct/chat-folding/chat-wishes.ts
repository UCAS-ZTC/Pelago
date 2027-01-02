// What somebody said that goes beyond the work of the moment. It must not leave an employee's sight with the matter it
// was said in. The best place for it is the employee's own notes, which stand in every call; whatever did not get there
// stays here in its own words. Three signs, because words alone miss the unusual phrasing: it says that it is to last, it
// was said without asking for any work, or it says how somebody wants things.
import { textAt, toolNameOf } from './chat-ledger'
import { opensChatRecord } from './chat-record-path'
import { ownerWords, type ChatCall, type ChatTurn } from './chat-turns'

// from now on, in future, every time, without exception, never, do not again, remember, always, by default, rule
const LASTING_RE =
  /\u4ee5\u540e|\u4ee5\u5f8c|\u4eca\u540e|\u4eca\u5f8c|\u4ece\u73b0\u5728|\u5f9e\u73fe\u5728|\u4ece\u4eca|\u5f9e\u4eca|\u6bcf\u6b21|\u4e00\u5f8b|\u6c38\u8fdc|\u6c38\u9060|\u4e0d\u8981\u518d|\u522b\u518d|\u5225\u518d|\u8bb0\u4f4f|\u8a18\u4f4f|\u603b\u662f|\u7e3d\u662f|\u59cb\u7ec8|\u59cb\u7d42|\u4e0b\u6b21|\u9ed8\u8ba4|\u9810\u8a2d|\u51e1\u662f|\u89c4\u77e9|\u898f\u77e9|\bfrom now on\b|\bin (?:the )?future\b|\balways\b|\bnever\b|\bevery time\b|\bremember\b|\bby default\b|\bwhenever\b|\bnext time\b/i
// wrong, mixed up, I said, should be, not what I
const CORRECTION_RE =
  /\u4e0d\u5bf9|\u4e0d\u5c0d|\u9519\u4e86|\u932f\u4e86|\u641e\u9519|\u641e\u932f|\u6211\u8bf4\u8fc7|\u6211\u8aaa\u904e|\u5e94\u8be5\u662f|\u61c9\u8a72\u662f|\bwrong\b|\bI (?:said|told you)\b|\bnot what I\b/i

// do not, must, only, as far as possible, best, like, hope, used to, be sure to
const MANNER_RE =
  /\u4e0d\u8981|\u4e0d\u7528|\u522b|\u5225|\u5fc5\u987b|\u5fc5\u9808|\u53ea\u80fd|\u53ea\u8981|\u5c3d\u91cf|\u76e1\u91cf|\u6700\u597d|\u559c\u6b22|\u559c\u6b61|\u8ba8\u538c|\u8a0e\u53ad|\u5e0c\u671b|\u4e60\u60ef|\u7fd2\u6163|\u52a1\u5fc5|\u52d9\u5fc5|\b(?:do not|don't|must|only|prefer|rather|like|hate|please no|avoid|without)\b/i
// thanks, well done, received, all right
const COURTESY_RE =
  /^(?:\u8c22\u8c22|\u8b1d\u8b1d|\u8f9b\u82e6|\u597d\u7684?|\u6536\u5230|\u4e0d\u9519|\u4e0d\u932f|\u660e\u767d|\u77e5\u9053\u4e86|\u6ca1\u4e8b|\u6c92\u4e8b|thanks|thank you|ok|okay|great|good|fine|nice|yes|no)[^\n]{0,12}$/i
const OWN_NOTES_RE = /(?:^|[\\/"' ])(?:MEMORY\.md|memory[\\/][^"'\s]+\.md)\b|\bbot memory\b/i
const STATEMENT_CHARS = 300
const MANNER_CHARS = 120

const sentencesOf = (words: string): string[] =>
  words
    .split(/(?<=[\u3002\uff01\uff1f!?])|(?<=\.)\s|\n/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)

/** The sentences that go beyond their matter: wishes that last, and corrections. */
export const lastingWishes = (words: string): string[] =>
  sentencesOf(words).filter((sentence) => LASTING_RE.test(sentence) || CORRECTION_RE.test(sentence))

const touchesOwnNotes = (call: ChatCall): boolean =>
  !call.failed &&
  !/^(?:read|list|grep|search|find)/i.test(toolNameOf(call)) &&
  OWN_NOTES_RE.test([textAt(call.input, 'path'), textAt(call.input, 'file_path'), textAt(call.input, 'command')].join(' '))

/** The employee wrote something into its notes in that turn: what was said is in every call of its from then on. */
export const savedToNotes = (turn: ChatTurn): boolean => turn.calls.some(touchesOwnNotes)

/** Words that asked for no work and were answered by none: a fact, a taste, a rule in whatever phrasing. */
export function saidWithoutOrder(turn: ChatTurn): string | null {
  const words = turn.opener.kind === 'person' ? turn.opener.text.trim() : ''
  const worked = turn.calls.some((call) => !touchesOwnNotes(call) && !opensChatRecord(call.input))
  return words && words.length <= STATEMENT_CHARS && !worked && !/[?\uff1f]/.test(words) && !COURTESY_RE.test(words)
    ? words
    : null
}

/** How somebody wanted it done that time. Shown beside the title once the words themselves are gone from sight. */
export const mannerOf = (turns: readonly ChatTurn[]): string[] => [
  ...new Set(
    turns
      .filter((turn) => !savedToNotes(turn))
      .flatMap((turn) => sentencesOf(ownerWords(turn.opener) ?? ''))
      .flatMap((sentence) => sentence.split(/[\uff1b;]/))
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length <= MANNER_CHARS && MANNER_RE.test(sentence))
  )
]
