// One question only: does the order plainly command a file of some kind ("write the daily report and save it as Word")? It is
// asked also of orders for a text. What the report says plays no part, so it can be wrong in one way only: by reading a
// command where there is none. Therefore every other reading wins.
import { DENIED, has, simplified, wordsOf } from './claims-words'

const NAME = '[^\\s\uff0c\u3002\u3001,;\uff1b]+\\.(?:docx?|xlsx?|pptx?|pdf|csv|txt|md|html?|png|jpe?g)'
/** Talk about such a file, not the file: an outline, a formula, a course. */
const ONLY_ABOUT =
  '(?!\\s*(?:\u6587\u4ef6|\u6587\u6863|\u6587\u6863\u7684|\u6863\u6848|\u8868\u683c|\u8868)?\\s*(?:\u7684|\u91cc|\u4e0a|\u7528|\u5927\u7eb2|\u63d0\u7eb2|\u6559\u7a0b|\u516c\u5f0f|\u5feb\u6377|\u8bfe|\u6280\u5de7|\u9898|\u601d\u8def|\u7ed3\u6784|\u6807\u9898|\u6587\u6848|\u5185\u5bb9|\u6b65\u9aa4|\u65b9\u6cd5|\u5939|\u540d|\u5417|\u6f14\u8bb2\u7a3f|\u8bb2\u7a3f|\u811a\u672c|\u4f7f\u7528|\u64cd\u4f5c|\u5165\u95e8|\u6307\u5357|\u6587\u5b57\u7a3f|\u6a21\u677f\u63a8\u8350|\u548c|\u8ddf|\u4e0e|\u6216))'
const KIND = `(?:(?:ms)?word|excel|ppt|pptx|powerpoint|pdf|csv|markdown|文件|文档|档案|电子表格|电子表|试算表|简报文件|幻灯片|${NAME})${ONLY_ABOUT}`
const SAVE_ZH = new RegExp(
  [
    // Saving: also into a folder or as a plain table.
    `(?:存|保存|储存|另存|导出|汇出|输出|放)(?:成|为|到|进|在|入)[^\uff0c\u3002\uff1b,;]{0,14}?(?:${KIND}|文件夹|资料夹|表格${ONLY_ABOUT})`,
    // Making: a table may be wanted in the chat, so that word alone is not enough here.
    `(?:做|整理|汇总|制作|生成|转|转换|写|排|弄)(?:成|为)[^\uff0c\u3002\uff1b,;]{0,12}?${KIND}`,
    `(?:做|制作|生成|出|新建|建)(?:一|两|三|个|份|张)[^\uff0c\u3002\uff1b,;]{0,24}?${KIND}`,
    `(?:存|导出|导)\\s*(?:(?:ms)?word|excel|ppt|pdf)(?![a-z])`,
    `用\\s*(?:(?:ms)?word|excel|ppt|powerpoint)\\s*(?:写|做|制作|整理)`
  ].join('|'),
  'i'
)
const KIND_EN = `(?:excel(?: file| sheet)?|spreadsheet|workbook|powerpoint|pptx?|pdf|csv|slide deck|(?:word |text |markdown )?(?:file|document)|msword|${NAME})(?!\\s+(?:format|formula|outline|tips?|course|on how|name|title|template for|shortcut))`
const SAVE_EN = new RegExp(
  [
    `\\b(?:save|export|store|put|turn|convert)\\b[^,.;]{0,50}?\\b(?:as|in|into|to)\\b[^,.;]{0,24}?\\b${KIND_EN}\\b`,
    `\\b(?:make|create|build|produce|prepare|generate)\\b (?:me |us )?(?:an?|the|one|two|three)\\s+(?:(?!(?:about|to|on|of|for|from|in|that|who|which|with|between)\\b)[\\w-]+\\s+){0,4}?${KIND_EN}\\b`
  ].join('|'),
  'i'
)

/** Anywhere in the order: it teaches, asks, sets a rule for later or leaves the file to somebody else. */
const NO_JOB = wordsOf(
  [
    '教我', '怎么', '如何', '怎样', '步骤', '教程', '为什么', '能不能', '能否', '可不可以', '是不是', '要不要', '区别', '不同', '有何', '哪个', '哪种', '还是', '对比', '比较', '关于', '练习', '以后', '今后', '往后', '从现在起', '一律', '统一', '习惯', '规定', '记住', '默认',
    '自己存', '自己做', '自己建', '自己转', '自己导', '自己弄', '自己保存', '我来存', '我来做', '我自己', '不用存', '不要存', '别存', '不用文件', '不存文件', '不要文件', '不用写文件', '不要写文件', '不要创建',
    '直接发给我', '直接回复', '直接告诉', '直接写在', '贴在这', '发在聊天', '纯文字', '如果', '要是', '假如', '需要的话', '必要时', '等我', '确认后', '同意后', '先别', '先不', '朗读', '念一', '读一遍', '读一下', '按钮', '选项', '菜单项'
  ],
  [
    'how (?:to|do|can|would|should)', 'teach', 'explain', 'why', 'which', 'whether', 'what (?:is|are|does|happens)', 'from now on', 'in (?:the )?future', 'always', 'every time', 'by default', 'in general', 'remember',
    'myself', 'on my own', "i(?:'ll| will| can| would)", 'if', 'once i', 'when i', 'after i', 'no files?', 'in the chat', 'steps', 'never', 'buttons?', 'menu items?'
  ]
)
/** A text that is given and only worked over: what stands on its other lines may look like a command. */
const GIVEN_TEXT = wordsOf(
  ['翻译', '译成', '译为', '翻成', '英译', '中译', '润色', '改写', '校对', '错别字', '语病', '病句', '通顺', '改成', '改得', '口吻', '语气', '缩写', '扩写', '仿写', '造句', '什么意思', '解释', '检查一下', '检查这', '检查语法', '翻一下'],
  ['translat\\w+', 'polish', 'rewrite', 'rephrase', 'reword', 'proofread', 'correct', 'grammar', 'spelling', 'paraphrase', 'sounds?', 'mean(?:s|ing)?', 'the (?:sentence|phrase|text|line)', 'check']
)
/** After other work has been ordered: saves the result of it. It names no thing of its own, which could belong to a text, and
 *  does not say "please", which a text says to its readers. */
const SAVES_RESULT = new RegExp(
  '^(?:并且|并|再|然后|最后|同时|直接|也|完成后|写好后|做好后|\\s)*(?:(?:把|将)(?:结果|译文|译稿|成品|成稿|全文|它|改好的|润色好的|英文版|中文版))?(?:也|都)?\\s*(?:存|保存|储存|另存|导|导出|汇出|输出|放到|放进|做成|做一?[份个张]|整理成|汇总成|制作成|转成)' +
    '|^(?:(?:and|then|finally|also)\\s+)*(?:save|export|store|put|turn|convert)\\s+(?:it|them|the (?:result|translation|final version|polished version|corrected version|english version)|everything|this)\\s+(?:as|in|into|to)\\b',
  'i'
)
/** As the first thing that is ordered: begins with the verb, or with what is to become the file. */
const FIRST_ORDER = new RegExp(
  '^(?:[\\d.)、*-]+\\s*)?(?:请你?|麻烦你?|劳烦|帮我|帮忙|给我|你)*\\s*(?:(?:把|将|给)[^，。]{1,40}?)?$|^(?:[\\d.)*-]+\\s*)?(?:(?:please|now|also|(?:can|could|would) you|i (?:need|want) you to|then)\\s+)*$',
  'i'
)
/** Somebody else is to do it, or it is told of him. */
const OTHER_ACTOR = new RegExp('我(?!的|店)|他|她|们|大家|客户|顾客|让|叫|告诉|提醒|通知|说|回复')
const FOR_ME = /(?:\u7ed9|\u5e2e|\u66ff|\u4e3a|\u53d1)\u6211/g
const PAST = /\u5df2|\u4e86|\u6628|\u521a\u624d|\b(?:was|were|has|have|had|been|already|yesterday)\b/i

/** Cuts at the first colon, quote or code: what follows is material. A title in book marks is only a title. */
const MATERIAL = /\uff1a|:(?=\s|$|[\u4e00-\u9fff])|["\u201c\u201d\u300c\u300e`]|(?:^|\s)['\u2018]/

export function commandsAFile(order: string): boolean {
  // "Word" the program, not "in a word".
  const plain = simplified(order.replace(/\bWord\b(?! (?:file|document)\b)/g, 'msword')).replace(/\u300a[^\u300b\n]*\u300b/g, ' ')
  if (/[?\uff1f](?![\w=&])|[\u5417\u5462](?=\s*(?:$|[\uff0c\u3002,\n]))/.test(plain) || has(NO_JOB, plain)) {
    return false
  }
  const end = MATERIAL.exec(plain)?.index
  const lines = plain.slice(0, end ?? plain.length).split('\n')
  return lines.some((line, lineNumber) => {
    const isGiven = has(GIVEN_TEXT, line)
    if (!isGiven && lines.slice(0, lineNumber).some((before) => has(GIVEN_TEXT, before))) {
      // Once a text is given to work over, only the line that says so still commands.
      return false
    }
    const parts = line.split(/[\u3002\uff01!\uff1b;\uff0c,]|\.(?=\s|$)/).map((part) => part.trim())
    return parts.some((part, index) => {
      const shape = commandIn(part, index === 0 && lineNumber < 2)
      return (
        shape !== null &&
        !SPEAKS.test(parts[index - 1] ?? '') &&
        !/^(?:s?he|they|i|we) (?:said|asked|shouted)\b/i.test(parts[index + 1] ?? '') &&
        // "Translate this, save as PDF" may be the very text. Not so when the text comes after, or the result is named.
        (!isGiven || end !== undefined || shape === 'of the result')
      )
    })
  })
}

const SPEAKS = /[\u558a\u8bf4\u9053\u95ee\u53eb\u7b54\u56de\u5531\u5ff5]$/
/** "Making a Word file of it is too much trouble" tells what one thinks of it. */
const IS_JUDGED = new RegExp('^\\s*(?:文件|文档)?\\s*(?:太|会|是|很|比|有|能|不|更|最|需要|算)')
const NAMES_RESULT = new RegExp('结果|译文|译稿|成品|成稿|全文|改好的|润色好的|英文版|中文版|the (?:result|translation|final|polished|corrected|english)', 'i')

function commandIn(part: string, isFirst: boolean): 'plain' | 'of the result' | null {
  const found = SAVE_ZH.exec(part) ?? SAVE_EN.exec(part)
  if (!found || has(DENIED, part) || PAST.test(part) || IS_JUDGED.test(part.slice(found.index + found[0].length))) {
    return null
  }
  const before = part.slice(0, found.index)
  const hasNoOther = !OTHER_ACTOR.test(before.replace(FOR_ME, ''))
  if (isFirst && FIRST_ORDER.test(before)) {
    return hasNoOther ? 'plain' : null
  }
  // "Translate it and save it as Word": the second half of one sentence.
  const half = /(?:\u5e76\u4e14|\u5e76|\u518d|\u7136\u540e|\band(?: then)?|\bthen)\s*$/i.test(before)
  return SAVES_RESULT.test(half ? part.slice(found.index) : part) && (!half || hasNoOther)
    ? (half && before.length > 3) || NAMES_RESULT.test(part)
      ? 'of the result'
      : 'plain'
    : null
}

/** The report says itself that there is no file, or asks for something first. */
export function speaksOfNoFile(report: string): boolean {
  const words = simplified(report)
  return (
    /[?\uff1f]/.test(words) ||
    words
      .split(/[\n\u3002\uff01!\uff1b;\uff0c,]|\.(?=\s|$)/)
      .some((part) => has(DENIED, part) && /\u6587\u4ef6|\u6587\u6863|\u6863\u6848|\u5b58|\u5bfc\u51fa|word|excel|ppt|pdf|\bfiles?\b|\bsav(?:e|ed|ing)\b|document|spreadsheet|attach/i.test(part))
  )
}
