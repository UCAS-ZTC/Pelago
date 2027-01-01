// What stands behind the last sentence without changing what it is: a remark in brackets, a note, a polite closing.
// "Which day is the stock-take? (Note: ...)" is as much a question as without the remark.

/** Something is there after all; "已交付过" speaks of another time. */
const HAS_RESULT =
  /(?:\u5df2|\u5df2\u7ecf|\u5df2\u7d93)(?:\u5b8c\u6210|\u5199\u597d|\u5beb\u597d|\u4fdd\u5b58|\u5199\u5165|\u5beb\u5165|\u751f\u6210|\u521b\u5efa|\u5efa\u7acb|\u5275\u5efa|\u4ea4\u4ed8|\u63d0\u4ea4|\u53d1\u9001|\u767c\u9001|\u66f4\u65b0|\u4fee\u6539|\u653e\u5230|\u653e\u5728)(?!\u8fc7|\u904e)|\b(?:saved|written|created|delivered|finished|completed|updated)\b/i
const NOTE = /^[*_>\s]*(?:\u6ce8\u610f?|\u9644?\u5907\u6ce8|\u9644?\u5099\u8a3b|\u9644\u6ce8|\u9644\u8a3b|\u8bf4\u660e|\u8aaa\u660e|\u63d0\u793a|\u53e6\u5916?|p\.?\s?s\.?|n\.?\s?b\.?|note|remark)[*_\s]*[:\uff1a]/i
const CLOSING =
  /^(?:\u975e\u5e38)?(?:\u8c22\u8c22|\u8b1d\u8b1d|\u611f\u8c22|\u611f\u8b1d|\u591a\u8c22|\u591a\u8b1d|\u8f9b\u82e6|\u9ebb\u70e6|\u9ebb\u7169|\u62dc\u6258|\u62dc\u8a17|\u76fc\u590d|\u76fc\u8986|\u671f\u5f85)[^\uff0c,\u3002.!\uff01?\uff1f\n]{0,12}$|^(?:\u6211)?\u7b49(?:\u5f85|\u5019)?(?:\u4f60|\u60a8|\u8001\u677f|\u8001\u95c6)\u7684?(?:\u56de\u590d|\u56de\u8986|\u7b54\u590d|\u7b54\u8986|\u56de\u7b54|\u786e\u8ba4|\u78ba\u8a8d|\u6d88\u606f|\u51b3\u5b9a|\u6c7a\u5b9a|\u6307\u793a)$|^(?:many )?(?:thanks?|thank you|cheers|(?:best|kind) regards|looking forward to)\b[^.!?\n]{0,40}$/i

/** "Once I know it I write it for you": what follows from the answer, behind the question for it. */
const ONCE_KNOWN =
  /^(?:(?:\u60a8|\u4f60)?(?:\u786e\u8ba4|\u78ba\u8a8d|\u56de\u590d|\u56de\u8986|\u544a\u8bc9\u6211|\u544a\u8a34\u6211)|\u6536\u5230|\u77e5\u9053|\u6709\u4e86|\u5b9a\u4e86)(?:\u65e5\u671f|\u7b54\u590d|\u56de\u590d)?(?:\u4e4b|\u4ee5)?(?:\u540e|\u5f8c)[\uff0c,]?\s*\u6211.{1,30}$|^(?:\u8fd9\u6837|\u9019\u6a23)[\uff0c,]?\s*\u6211(?:\u5c31|\u624d|\u53ef\u4ee5|\u80fd|\u597d).{1,30}$/

const OPENS: Readonly<Record<string, string>> = { ')': '(', '\uff09': '\uff08', ']': '[', '\u3011': '\u3010' }

/** Where the brackets at the very end open, if a sentence or a line ended right before them. */
function bracketsAtEnd(text: string): number {
  const close = text.at(-1)!
  const open = OPENS[close]
  let depth = 0
  for (let at = text.length - 1; open !== undefined && at >= 0; at -= 1) {
    depth += text[at] === close ? 1 : text[at] === open ? -1 : 0
    if (depth === 0) {
      return at === 0 || /[?\uff1f\u3002.!\uff01\n]\s*$/.test(text.slice(0, at)) ? at : -1
    }
  }
  return -1
}

function asideAtEnd(text: string): number {
  const brackets = bracketsAtEnd(text)
  if (brackets !== -1) {
    return brackets
  }
  const paragraph = text.length - text.split(/\n\s*\n/).at(-1)!.length
  const line = text.lastIndexOf('\n') + 1
  const noteAt = [paragraph, line].find((at) => NOTE.test(text.slice(at)))
  if (noteAt !== undefined) {
    return noteAt
  }
  const closing = /[^?\uff1f\u3002.!\uff01\n]+[\u3002.!\uff01~]*$/.exec(text)
  const last = closing?.[0].replace(/[\u3002.!\uff01~]+$/, '').trim() ?? ''
  return closing && (CLOSING.test(last) || ONCE_KNOWN.test(last)) ? closing.index : -1
}

/** The text without such asides, and the asides. One that tells of a result stays where it is, and something always stays. */
export function splitAsides(text: string): { said: string; asides: string } {
  let said = text.trim()
  let asides = ''
  for (;;) {
    const at = said === '' ? -1 : asideAtEnd(said)
    const aside = at > 0 ? said.slice(at) : ''
    if (aside === '' || HAS_RESULT.test(aside)) {
      return { said, asides }
    }
    asides = `${aside}\n${asides}`
    said = said.slice(0, at).trimEnd()
  }
}

/** It offers more, or asks how the result is liked. */
const OFFER =
  /(?:\u9700\u8981|\u8981\u4e0d\u8981|\u8981|\u60f3\u8981|\u5e0c\u671b|\u662f\u5426)(?:\u6211|\u518d|\u7ee7\u7eed|\u7e7c\u7e8c|\u5e2e|\u5e6b|\u53e6|\u5176\u4ed6|\u522b\u7684|\u5225\u7684)|\u8fd8(?:\u6709|\u9700\u8981|\u8981)|\u9084(?:\u6709|\u9700\u8981|\u8981)|\u6ee1\u610f|\u6eff\u610f|\u53ef\u4ee5\u5417|\u53ef\u4ee5\u55ce|\u884c\u5417|\u884c\u55ce|\u5982\u4f55[?\uff1f]$|\u600e\u4e48\u6837|\u600e\u9ebc\u6a23|\b(?:would you like|do you want|want me to|shall i|should i|can i help|anything else|is (?:this|that) (?:ok|fine)|happy with)\b/i
/** "I need to know the date." */
const NEEDS_TO_KNOW =
  /^(?:(?:\u8001\u677f|\u8001\u95c6|\u60a8\u597d|\u4f60\u597d)[\uff0c,]?\s*)?\u6211(?:\u8fd8|\u9084)?\u9700\u8981(?:\u5148)?(?:\u5411\u60a8|\u5411\u4f60|\u548c\u60a8|\u8ddf\u60a8)?(?:\u77e5\u9053|\u786e\u8ba4|\u78ba\u8a8d|\u4e86\u89e3|\u660e\u786e|\u660e\u78ba)/
/** "Understood, boss." */
const IS_COURTESY =
  /^(?:\u597d(?:\u7684)?|\u660e\u767d(?:\u4e86)?|\u6536\u5230(?:\u4e86)?|\u4e86\u89e3(?:\u4e86)?|\u77e5\u9053\u4e86|\u6ca1\u95ee\u9898|\u6c92\u554f\u984c|\u8001\u677f|\u8001\u95c6|[\u60a8\u4f60]\u597d|\u8c22\u8c22|\u8b1d\u8b1d|[\uff0c,\s])+$/
/** Something was found out or is listed in the same breath, so it is not only a wish to know. */
const TELLS_MORE = /\u5df2|\u8fc7|\u904e|[:\uff1a]/
/** Nothing is said but courtesies, what it needs to know, and the question for it. */
const onlyNeedsToKnow = (sentences: readonly string[]): boolean => {
  const isNeed = (one: string): boolean => NEEDS_TO_KNOW.test(one) && one.length <= 50 && !TELLS_MORE.test(one)
  return sentences.some(isNeed) && sentences.every((one) => isNeed(one) || IS_COURTESY.test(one) || /[?\uff1f]$/.test(one))
}
const ASKS_FIRST =
  /\u5148(?:\u95ee|\u554f|\u8bf7\u6559|\u8acb\u6559|\u8bf7\u793a|\u8acb\u793a|(?:\u8ddf|\u5411|\u548c|\u4e0e|\u8207)?(?:\u4f60|\u60a8|\u8001\u677f|\u8001\u95c6)?(?:\u786e\u8ba4|\u78ba\u8a8d|\u6838\u5b9e|\u6838\u5be6))|\b(?:ask|check with|confirm with) (?:you|the owner) (?:first|before)|\bbefore i (?:can )?(?:write|start|begin|go on|continue|finish|do)\b|\bi (?:first )?need to (?:know|ask|confirm)\b/i
const IS_MISSING =
  /(?:\u6ca1\u6709?|\u6c92\u6709?|\u672a|\u4e0d)(?:\u5199|\u5beb|\u8bf4|\u8aaa|\u7ed9\u51fa?|\u7d66\u51fa?|\u63d0\u4f9b|\u6ce8\u660e|\u8a3b\u660e|\u6307\u660e|\u6307\u5b9a|\u660e\u786e|\u660e\u78ba|\u786e\u5b9a|\u78ba\u5b9a|\u77e5\u9053|\u6e05\u695a|\u544a\u8bc9|\u544a\u8a34)|\u7f3a\u5c11|\u5fd8\u4e86|\u5fd8\u8a18|\u5fd8\u8bb0|\b(?:is missing|not (?:given|specified|stated|known|clear)|(?:don't|do not) know|unclear)\b/i
const DONE_WORK = /(?:\u5b8c\u6210|\u505a\u597d|\u6539\u597d|\u5199\u597d|\u5beb\u597d|\u7b97\u597d)\u4e86|\u5982\u4e0b[:\uff1a]?|\b(?:here (?:is|are)|done)\b/i

/** True for a short text that asks for what is missing before the work can be done, with the reason before the question.
 *  An offer behind a result, and a question about it, are no such thing. */
export function asksForWhatIsMissing(said: string, asides: string, sentences: readonly string[]): boolean {
  const last = sentences.at(-1)
  return (
    last !== undefined &&
    /[?\uff1f]$/.test(last) &&
    /[?\uff1f]["'\u201d\u300d\u300f*_\s]*$/.test(said) &&
    sentences.length <= 4 &&
    said.length <= 300 &&
    !OFFER.test(last) &&
    !HAS_RESULT.test(said) &&
    !DONE_WORK.test(said) &&
    (onlyNeedsToKnow(sentences) || ASKS_FIRST.test(`${said}\n${asides}`) || IS_MISSING.test(said))
  )
}
