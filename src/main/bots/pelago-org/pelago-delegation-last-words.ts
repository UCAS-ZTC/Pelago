// Whether the last words of a turn are no result: they only ask, or say what the employee is going to do.
import { isCallAsText } from '../pelago-claims/claims-call-as-text'
import { asksForWhatIsMissing, splitAsides } from './pelago-delegation-last-words-asides'

const SENTENCE_END = /[\n\u3002\uff01!\uff1b;]+|(?<=[?\uff1f])|\.(?=\s|$)/
/** "Once you answer I will go on and report the result." Waiting alone is not enough: a finished draft may wait for a yes. */
const WAITS_TO_WORK = [
  /(?:\u7b49|\u5f85|\u6536\u5230|\u5f97\u5230)(?:\u5f85|\u5230)?(?:\u4f60|\u60a8|\u8001\u677f|\u8001\u95c6|\u4e3b\u7ba1)?\u7684?.{0,6}(?:\u7b54\u590d|\u7b54\u8986|\u56de\u590d|\u56de\u8986|\u56de\u7b54|\u786e\u8ba4|\u78ba\u8a8d|\u51b3\u5b9a|\u6c7a\u5b9a|\u6307\u793a|\u9009\u62e9|\u9078\u64c7)(?:\u4e86|\u4e4b|\u4ee5)?(?:\u540e|\u5f8c|\u518d|\u5c31).{0,12}(?:\u6267\u884c|\u57f7\u884c|\u7ee7\u7eed|\u7e7c\u7e8c|\u5f00\u59cb|\u958b\u59cb|\u52a8\u624b|\u52d5\u624b|\u5904\u7406|\u8655\u7406|\u6c47\u62a5|\u56de\u5831|\u5f59\u5831|\u5b8c\u6210)/,
  /\b(?:once|when|as soon as|after) (?:you|the owner|i (?:have|get|hear)).{0,60}\bi(?:'|\u2019)?(?:ll| will)\b.{0,40}\b(?:go on|continue|proceed|start|begin|do|run|finish|report)\b/i,
  /\bwaiting for (?:your|the owner(?:'|\u2019)s?|an?) (?:answer|reply|decision|confirmation|choice).{0,20}\b(?:before|to (?:go on|continue|proceed|start))\b/i
] as const
/** "Tell me the date, then I write the notice." Not "tell me what to change and I will": that stands behind a result. */
const WRITES_ONCE_TOLD =
  /(?:\u544a\u8bc9|\u544a\u8a34|\u544a\u77e5|\u56de\u590d|\u56de\u8986)\u6211.{0,30}[\uff0c,]\s*\u6211(?:\u5c31|\u518d|\u624d|\u4f1a|\u6703|\u9a6c\u4e0a|\u99ac\u4e0a|\u7acb\u523b|\u5199\u597d|\u5beb\u597d|\u5b8c\u6210).{0,14}(?:\u5199|\u5beb|\u53d1|\u767c|\u505a|\u5f00\u59cb|\u958b\u59cb|\u7ee7\u7eed|\u7e7c\u7e8c|\u5b8c\u6210|\u4ea4)/
/** "Give me a word, I start at once", "tell me the day so that I can change it". */
const NEEDS_A_WORD =
  /(?:\u7ed9|\u7d66)(?:\u6211)?(?:\u4e00)?(?:\u4e2a|\u500b)?(?:\u6307\u793a|\u7b54\u590d|\u7b54\u8986|\u56de\u590d|\u56de\u8986|\u51c6\u4fe1|\u6e96\u4fe1)[\uff0c,]\s*\u6211|(?:\u544a\u8bc9|\u544a\u8a34|\u544a\u77e5)\u6211.{0,30}[\uff0c,]\s*\u6211\u597d/
const IS_CONDITION = /\u5982|\u82e5|\u8981\u662f/
const IF_ANYTHING = /\u5982|\u82e5|\u8981\u662f|\u6539|\u8c03\u6574|\u8abf\u6574|\u8fd8|\u9084|\u5176\u4ed6|\u5225\u7684|\u522b\u7684/
/** "I will start now." */
const ANNOUNCES = [
  /^(?:\u597d\u7684?[\uff0c,]?)?(?:\u6211(?:\u73b0\u5728|\u73fe\u5728|\u9a6c\u4e0a|\u99ac\u4e0a|\u7acb\u523b|\u7acb\u5373|\u7a0d\u540e|\u7a0d\u5f8c|\u8fd9\u5c31|\u9019\u5c31)|(?:\u73b0\u5728|\u73fe\u5728|\u9a6c\u4e0a|\u99ac\u4e0a|\u63a5\u4e0b\u6765|\u63a5\u4e0b\u4f86|\u7a0d\u540e|\u7a0d\u5f8c)\u6211)(?:\u4f1a|\u6703|\u5c31|\u5c06|\u5c07|\u5148|\u53bb)?(?:\u5f00\u59cb|\u958b\u59cb|\u7ee7\u7eed|\u7e7c\u7e8c|\u53bb|\u5148|\u6765|\u4f86|\u6267\u884c|\u57f7\u884c|\u5904\u7406|\u8655\u7406|\u6c47\u62a5|\u56de\u5831)/,
  /^(?:ok(?:ay)?[,.]? )?(?:i(?:'|\u2019)?(?:ll| will)(?: now| then| next)?|let me(?: now)?|next,? i(?:'|\u2019)?(?:ll| will)) (?:start|begin|go on|continue|look|check|write|do|run|report|get|try)\b/i
] as const
/** It was done after all. */
const DONE = /(?:\u5df2|\u5df2\u7ecf|\u5df2\u7d93)(?:\u6267\u884c|\u57f7\u884c|\u5b8c\u6210|\u5904\u7406|\u8655\u7406|\u6c47\u62a5|\u56de\u5831)|\b(?:done|finished|completed)\b/i
/** It says itself that the question went out, or that it waits. */
const ASKED = /(?:\u5df2|\u5df2\u7ecf|\u5df2\u7d93).{0,6}(?:\u5411|\u8bf7|\u8acb|\u95ee|\u554f|\u53d1\u51fa|\u767c\u51fa|\u63d0\u51fa).{0,40}(?:\u95ee\u9898|\u554f\u984c|\u9009\u62e9|\u9078\u64c7|\u786e\u8ba4|\u78ba\u8a8d|\u8be2\u95ee|\u8a62\u554f)|\bi (?:have )?asked\b/i

const sentencesOf = (text: string): string[] =>
  text.split(SENTENCE_END).map((part) => part.trim()).filter((part) => /[\p{L}\p{N}]/u.test(part))

const isAny = (patterns: readonly RegExp[], text: string): boolean => patterns.some((pattern) => pattern.test(text))

/** True when the last paragraph does nothing but ask or say what will be done, the whole text is one question, or it is
 *  a patch or a call that was written down and not made. Remarks, notes and closings behind it change nothing. */
export function onlyAsksOrAnnounces(text: string): boolean {
  if (isCallAsText(text)) {
    return true
  }
  const { said, asides } = splitAsides(text)
  return asksOrAnnounces(text) || (asides !== '' && asksOrAnnounces(said)) || asksForWhatIsMissing(said, asides, sentencesOf(said))
}

function asksOrAnnounces(text: string): boolean {
  const last = sentencesOf(text.trim().split(/\n\s*\n/).at(-1) ?? '')
  const all = sentencesOf(text)
  if (last.length === 0) {
    return false
  }
  if (all.length <= 2 && all.every((sentence) => /[?\uff1f]$/.test(sentence))) {
    return true
  }
  const goesOn = (sentence: string): boolean =>
    !DONE.test(sentence) &&
    (isAny(WAITS_TO_WORK, sentence) ||
      (NEEDS_A_WORD.test(sentence) && !IS_CONDITION.test(sentence)) ||
      (WRITES_ONCE_TOLD.test(sentence) && !IF_ANYTHING.test(sentence)) || isAny(ANNOUNCES, sentence))
  return (
    last.some(goesOn) &&
    last.every((sentence) => goesOn(sentence) || ASKED.test(sentence) || /[?\uff1f]$/.test(sentence))
  )
}
