// The words of a question that say what it is about, to look them up one by one: a whole question as one search finds
// nothing, because no note holds all of its words.
import { containsCjk, segmentCjkText } from './cjk-tokenizer'

const NOT_A_WORD = /[^\p{L}\p{N}]+/u
/** Single characters that join words and are no part of a name. */
const JOINS = new Set('的了是在和与或跟把被给让请对就也都还要能会可不没有吗呢吧啊呀么等及以按从到向为用由将该这那哪谁几多个份封次位张')
const ONLY_DIGITS = /^\d+$/

/** Words that stand in any question, whatever it is about. */
const ANY_QUESTION = new Set([
  '我们', '你们', '您们', '他们', '自己', '公司', '请问', '请您', '麻烦', '是否', '能否', '可否', '什么', '多少', '怎么', '怎样',
  '如何', '哪些', '哪个', '哪里', '哪位', '几个', '可以', '需要', '应该', '应当', '必须', '一下', '一个', '一份', '这个', '那个',
  '这次', '这封', '这份', '这些', '那些', '还是', '不是', '就是', '还有', '或者', '以及', '如果', '因为', '所以', '但是', '目前', '现在', '已经', '没有',
  '相关', '具体', '情况', '问题', '信息', '内容', '确认', '提供', '告诉', '告知', '说明', '补充', '决定', '选择', '知道', '了解',
  '主人', '老板', '创始人', '幕僚长', '主管', '您好', '你好', '谢谢', '使用', '进行', '要求', '事项', '任务', '工作', '关于', '其他',
  '时候', '是不是', '有没有', '要不要', '为了', '以下', '以上', '任何', '直接', '继续', '希望', '我方', '对方', '部门',
  'the', 'and', 'for', 'you', 'are', 'was', 'not', 'but', 'any', 'all', 'can', 'our', 'your', 'their', 'this', 'that', 'these',
  'those', 'with', 'from', 'into', 'about', 'what', 'which', 'when', 'where', 'who', 'whom', 'how', 'why', 'should', 'would',
  'could', 'shall', 'will', 'may', 'must', 'have', 'has', 'had', 'does', 'did', 'need', 'needs', 'want', 'know', 'please', 'tell',
  'there', 'here', 'use', 'using', 'one', 'some', 'other', 'company', 'owner', 'question', 'information', 'task', 'work'
])

/** The dictionary takes a name it does not know apart into single characters; those are put together again. */
function withNames(words: readonly string[]): string[] {
  const out: string[] = []
  let name = ''
  for (const word of [...words, '']) {
    if (containsCjk(word) && [...word].length === 1 && !JOINS.has(word)) {
      name += word
      continue
    }
    if (name) {
      out.push(name)
      name = ''
    }
    if (word) {
      out.push(word)
    }
  }
  return out
}

export function askedWords(question: string): string[] {
  const words = question
    .normalize('NFC')
    .toLowerCase()
    .split(NOT_A_WORD)
    .flatMap((part) => withNames(segmentCjkText(part).split(NOT_A_WORD)))
    .filter((word) =>
      containsCjk(word) ? [...word].length >= 2 : word.length >= 3 && !ONLY_DIGITS.test(word)
    )
  return [...new Set(words)].filter((word) => !ANY_QUESTION.has(word))
}
