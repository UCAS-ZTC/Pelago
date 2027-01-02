// The owner wrote while work is out, and no colleague heard of it: whether that may matter, by the words alone. It never
// says that somebody is at fault; it only leaves out what plainly has nothing to do with the work.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { has, simplified, wordsOf } from './claims-words'

/** Words of somebody who wants something otherwise than it was said. */
const CHANGES = wordsOf(
  ['改', '换', '不要', '不用', '不做', '取消', '去掉', '删', '加上', '增加', '再加', '加一', '减', '提前', '推迟', '延后', '延期', '调整', '变成', '变为', '变更', '更新', '补充', '另外', '还要', '先停', '暂停', '为准', '别写', '别用', '别做', '别放', '不是'],
  ['instead', 'chang(?:e[ds]?|ing)', 'rather', 'no longer', "don't", 'do not', 'cancel\\w*', 'remove', 'drop', 'add', 'also', 'postpone\\w*', 'earlier', 'later', 'replace', 'update', 'make (?:it|them)', 'switch', 'not \\w+ but']
)
/** "I have told everybody": said to have gone to somebody, not a notice as a thing. */
const TOLD = wordsOf(['通知', '转告', '转达', '传达', '知会', '同步', '告知', '告诉', '下发'], ['notif(?:y|ied|ying)', 'told', 'tell(?:ing)?', 'inform(?:ed|ing)?', 'passed (?:it|this|that) on', 'let \\w+ know'])
const SOMEBODY = wordsOf(['各', '部门', '同事', '大家', '他们', '她们', '主管', '员工', '所有人'], ['everybody', 'everyone', 'them', 'team', 'departments?', 'colleagues?', 'all'])
/** "Write these yourself, hand them to nobody." */
const FOR_ONE_ALONE = wordsOf(['不用交给', '不要交给', '别交给', '你自己写', '请自己', '你自己做', '自己来做'], ['do (?:it|this) yourself', 'on your own'])
const ONLY_THANKS =
  /^(?:\u597d\u7684?|\u8c22\u8c22.{0,3}|\u591a\u8c22|\u8f9b\u82e6.{0,3}|\u6536\u5230|\u884c|\u53ef\u4ee5|\u55ef+|\u4e0d\u9519|\u5f88\u597d|ok(?:ay)?|thanks?(?: a lot)?|thank you|great|good|got it|fine|yes|perfect)$/i
const ASKS = /[?\uff1f]$|(?:\u5417|\u5462|\u600e\u4e48\u6837|\u5982\u4f55|\u4e86\u6ca1|\u6ca1\u6709|\u5230\u54ea\u4e86|\u591a\u4e45)$/

const sentencesOf = (text: string): string[] =>
  (simplified(text).match(/[^\n\u3002\uff01!?\uff1f;\uff1b\uff0c,]+[?\uff1f]?/g) ?? []).map((part) => part.trim()).filter(Boolean)

/** Pairs of Chinese characters and longer words of other scripts. */
function termsIn(text: string): Set<string> {
  const plain = simplified(text).toLowerCase()
  const pairs = (plain.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap((run) =>
    Array.from({ length: Math.max(0, run.length - 1) }, (_, index) => run.slice(index, index + 2))
  )
  return new Set([...pairs, ...(plain.match(/[a-z]{4,}/g) ?? [])])
}

function claimsToHaveTold(answer: string, names: readonly string[]): boolean {
  return simplified(answer)
    .split(/[\n\u3002\uff01!;\uff1b]/)
    .some((sentence) => has(TOLD, sentence) && (has(SOMEBODY, sentence) || names.some((name) => sentence.includes(simplified(name)))))
}

/** False only for what plainly has nothing to do with the work that is out: thanks, a question, another subject. */
export function mayConcernWork(input: {
  words: string
  answer: string
  hasWorked: boolean
  tasks: readonly Pick<PelagoDelegationRecord, 'title' | 'body'>[]
  names: readonly string[]
}): boolean {
  const { words, answer, hasWorked, tasks, names } = input
  if (claimsToHaveTold(answer, names)) {
    return true
  }
  if (has(FOR_ONE_ALONE, simplified(words))) {
    return false
  }
  const sentences = sentencesOf(words)
  const changes = has(CHANGES, simplified(words))
  if (sentences.every((one) => ONLY_THANKS.test(one)) || (!changes && sentences.every((one) => ASKS.test(one) || ONLY_THANKS.test(one)))) {
    return false
  }
  if (ASKS.test(sentencesOf(answer).at(-1) ?? '')) {
    // The employee asks back first; the owner's answer comes as a message of its own.
    return false
  }
  const known = termsIn(tasks.map(({ title, body }) => `${title}\n${body}`).join('\n'))
  const shared = [...termsIn(words)].filter((term) => known.has(term)).length
  return shared > 1 || (changes && !hasWorked)
}
