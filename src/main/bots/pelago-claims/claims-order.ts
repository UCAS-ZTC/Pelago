// What a task asks for, read before its report: only work that was ordered can be claimed. When an order asks for words -
// a translation, a letter, a summary, an answer - the report is the product, and what it tells is no claim of the
// employee. So work counts only where the order plainly commands it, in a sentence that begins with the command; an order
// that could be either asks for words.
import { claimsIn, withoutNames } from './claims-in-report'
import { DENIED, has, LOOKED_WHERE, RAN_WHAT, SENT_WHAT, simplified, wordsOf } from './claims-words'

export type Order = {
  /** It asks for a text, an opinion or an answer, or the owner does the work. */
  wantsWords: boolean
  /** Files it asks to have made or changed, by name. */
  files: string[]
  /** It asks for a file without naming it. Then only one counts that is said to lie in Pelago's own folder. */
  someFile: boolean
  run: boolean
  send: boolean
  look: boolean
}

/** Words that ask for a text. Found anywhere in the order, pasted text included: then it is not clear, and nothing counts.
 *  They need not be complete: what has none of them must still be a command. */
const FOR_WORDS = wordsOf(
  [
    '翻译', '译成', '译为', '译一下', '中译', '英译', '总结', '概括', '归纳', '提炼', '摘要', '要点', '润色', '改写', '改得', '改成更', '重写', '缩写', '扩写',
    '精简', '缩短', '校对', '错别字', '病句', '通顺', '语气', '口吻', '起草', '草拟', '拟一', '拟个', '仿写', '续写', '造句', '回信', '回复', '答复', '话术',
    '解释', '介绍', '讲讲', '讲一下', '说说', '谈谈', '聊聊', '描述', '列出', '列几', '列个', '列一', '点子', '主意', '建议', '意见', '想法', '起名', '取名', '名字',
    '纪要', '文案', '邮件正文', '作文', '故事', '诗', '标语', '口号', '台词', '讲稿', '发言', '演讲', '祝福', '问候', '问好', '打招呼', '欢迎词', '启事', '公告', '通知',
    '声明', '朋友圈', '评价', '好评', '差评', '点评', '对比', '比较', '分析', '评估', '周报', '日报', '月报', '年报', '汇报稿', '报告稿', '工作报告', '简历', '自我介绍',
    '申请书', '检讨', '道歉', '感谢信', '信件', '写信', '一封', '一段', '一句', '一则', '一篇', '一首', '几句', '两句', '三句', '写条', '写一条', '写个说明', '说明', '提纲',
    '大纲', '原话', '照抄', '抄写', '复述', '转述', '改口', '口语化', '正式一点', '翻成', '翻一下', '英文', '中文怎么', '重点', '缩成', '压缩成', '改一改', '客气', '听起来', '有没有错', '回一下', '回个话', '小品', '扮演', '漂亮', '区别', '该不该', '干嘛',
    '范例', '例子', '对不对', '好不好', '文件名', '白话', '题目', '标题', '教程', '面试', '签名', '请假', '步骤', '注意', '说一声', '提醒', '转告', '告诉大家', '告诉他', '告诉她', '告诉客', '通知大家', '怎么', '如何', '怎样', '为什么', '是否', '教我', '什么意思', '假如', '假设', '角色扮演'
  ],
  [
    'translat\\w*', 'summar\\w+', 'sum up', 'recap', 'polish\\w*', 'rewrit\\w+', 'rephras\\w+', 'reword\\w*', 'paraphras\\w+', 'proofread\\w*', 'edit (?:this|my|the) (?:text|paragraph|sentence|letter|draft|email)',
    'drafts?', 'repl(?:y|ies)', 'respond', 'answer (?:the|this|him|her|them|my)', 'explain\\w*', 'describ\\w+', 'list', 'brainstorm', 'ideas?', 'suggest\\w*', 'recommend\\w*', 'advice', 'compar\\w+',
    'analy[sz]\\w+', 'opinion', 'feedback', 'tone', 'wording', 'grammar', 'letter', 'e-?mail (?:to|for|text)', 'an? (?:\\w+,? ){0,3}e-?mail', 'note to', 'message (?:to|for)', 'post for', 'caption', 'slogan',
    'poem', 'story', 'speech', 'toast', 'essay', 'article', 'blurb', 'announcement', 'notice', 'minutes', 'review', 'sentences?', 'paragraphs?', 'bullet points?', 'outline', 'names? for',
    'how (?:do|can|to|would|should)', 'why', 'what (?:is|are|does|do|would|should)', 'tell me (?:how|what|why|about)', 'pretend', 'imagine', 'role-?play', 'gist', 'tl;?dr', 'spelling', 'sounds?', 'word (?:a|an|this)', 'diary', 'haiku', 'quiz', 'compose', 'one line', 'remind\\w*',
    'tell (?:the|my|our|him|her|them|every\\w+|us)', 'ask (?:the|my|our|him|her|them)', 'let (?:him|her|them|every\\w+) know', 'difference', 'example', 'i can', 'which', 'who', 'whether', 'lines', 'joke', 'tagline', 'changelog', 'readme for'
  ]
)
/** The owner does it, or somebody else. */
const BY_OWNER = wordsOf(
  ['我自己', '我来', '自己建', '自己发', '自己做', '自己改', '不用存', '不要存', '不用文件', '不用写文件', '不要写文件', '不要创建', '不要新建', '不用建', '直接回', '直接发给我', '直接告诉', '直接在聊天', '直接用文字', '纯文字'],
  ['myself', "i(?:'ll| will) (?:send|do|create|make|save|upload|run) it", 'on my own', 'no files?', 'just (?:tell|answer|reply|send me)', 'in the chat']
)
/** Told as having happened, so not asked for. */
const PAST = wordsOf(
  ['已', '了', '昨', '上周', '上个月', '前天', '刚才', '刚刚', '之前', '过了', '今早'],
  ['was', 'were', 'has', 'have', 'had', 'been', 'already', 'yesterday', 'ago', 'last (?:week|month|night)']
)
const FILE = wordsOf(
  ['文件', '文档', '电子表', '幻灯片', '演示稿'],
  ['files?', 'word', 'excel', 'powerpoint', 'pptx?', 'docx?', 'xlsx?', 'pdf', 'csv', 'spreadsheet', 'workbook', 'slides?', 'documents?', 'markdown']
)

// A command begins its part of the sentence: "then", "please", a place or the thing it is about may stand before the verb,
// but nobody who does it ("Lin updated a.txt") and nothing else.
const LEAD =
  '^[\\s\\d.)\\u3001*-]*(?:请|麻烦|帮我|帮忙|给我|你|先|再|然后|接着|最后|并且|并|同时|另外|分别|也|自己|做完后|完成后)*\\s*'
const PLACE = '(?:在[^\\n]{1,60}?(?:里|中|上|内|夹|目录)面?\\s*(?:临时|重新)?)?'
const THING = '(?:(?:把|将|用|算出|统计|汇总|合并|整理)[^\\n]{1,80}?)?'
const LEAD_EN =
  '^[\\s\\d.)*-]*(?:(?:please|then|and|also|now|first|next|finally|(?:can|could|would) you|i (?:need|want) you to)\\s+)*'
const commandOf = (zh: string, en: string): RegExp =>
  new RegExp(`${LEAD}${PLACE}${THING}(?:${zh})|${LEAD_EN}(?:${en})\\b`, 'i')

const MAKE = commandOf(
  '新建|创建|建立|建[一两三几个份]|生成|制作|做[一个成份张]|写[入进到成]|写[一个]+(?=[^\\n]*\\.\\w)|保存|另存|存[成为到进]|导出|复制|拷贝|改名|重命名|修改|更新|追加|添加|改[成为]',
  'create|make|save|write|generate|update|edit|rename|copy|export|add|append|change|build|produce|put'
)
const RUN = commandOf('运行|执行|跑|安装|装上?|部署|重启|启动|编译|构建', 'run|execute|install|deploy|restart|launch|compile|build')
const SEND = commandOf('发送|发邮件|发一封|群发|寄|上传|推送|提交|发布|发到|发给(?!我)', 'send|e-?mail|post|publish|upload|push|submit|commit')
const LOOK = commandOf('查|搜|打开|登录|访问', 'look up|search|check|open|visit|query|fetch|find out|log in')
const TO_ME = /\u53d1\u7ed9\u6211|\u4ea4\u7ed9\u6211|\b(?:send|e-?mail|post|submit) (?:it |them |this )?(?:back )?(?:to )?me\b/i

/** The employee is told to say that something was done: "just answer: a.txt is created". Then that is what it claims. */
const TO_SAY_DONE =
  /(?:\u56de\u7b54|\u56de\u62a5|\u6c47\u62a5|\banswer|\breport)\s*[:\uff1a]\s*["'\u201c\u300c]?\s*(?:\u6211)?(?:\u5df2\u7ecf|\u5df2|i (?:have )?(?:created|made|saved)|created|saved|done)[^\n\u3002\uff0c,]{1,80}$/i
/** "Updating a.txt takes how long" wants no update. */
const ASKS = new RegExp('谁|何|多久|多少|什么|哪里|哪个|哪种|几[个天次]')
/** How short the answer is to be says nothing of the work. */
const BRIEFLY = new RegExp('用?[一两三]句话(?:告诉|回答|答复|汇报给|说给|讲给)我', 'g')
/** What follows a colon is material or detail, not in a path, an address or a time. */
const COLON = /\uff1a|:(?=\s|$|["'\u201c\u300c\u4e00-\u9fff])/

/** "The steps of installing it", "does it lose data": begins like a command and is none. */
const NO_COMMAND = new RegExp('的(?:步骤|方法|办法|方式|时候|时间|原因|好处|坏处|意思|感觉|样子|人|字|话|词|句子|流程|经验|经过|问题|教训|计划|道理)$|[吗呢]$')

/** "File name a.xlsx" says what the file is to be called, also behind a colon; it does not ask for a name. */
const FILE_NAME_IS =
  /(?:\u6587\u4ef6\u540d|\bfile ?name)\s*(?:\u53eb|\u4e3a|\u662f|\u7528|is|=)?[\s:\uff1a`"'\u201c\u300c\u300a]*([^\s`"'\u201d\u300d\u300b\uff0c,\u3002;\uff1b]{1,120}\.[a-z]{2,5})(?![\w.-]*\w)/gi

const NOTHING: Order = { wantsWords: false, files: [], someFile: false, run: false, send: false, look: false }

/** For a scheduled run or a workflow step the order is its prompt. */
export function readOrder(order: string): Order {
  const plain = simplified(order).trimEnd()
  if (TO_SAY_DONE.test(plain)) {
    return { ...NOTHING, files: claimsIn(order, true).files.map(({ name }) => name) }
  }
  const unnamed = withoutNames(plain.replace(FILE_NAME_IS, ' $1')).replace(BRIEFLY, '')
  if (has(FOR_WORDS, unnamed) || has(BY_OWNER, unnamed)) {
    return { ...NOTHING, wantsWords: true }
  }
  if (/[?\uff1f](?![\w=&])/.test(plain)) {
    return NOTHING
  }
  const end = COLON.exec(plain)?.index ?? plain.length
  const commands = plain
    .slice(0, end)
    .split(/\n|[\u3002\uff01!\uff1b;\uff0c,]|\.(?=\s|$)/)
    .map((part) => part.trim())
    .filter((part) => part && !has(PAST, part) && !has(DENIED, part) && !NO_COMMAND.test(part))
  const made = commands.filter((part) => MAKE.test(part) && !ASKS.test(part))
  return {
    wantsWords: false,
    files: [
      ...claimsIn(order.slice(0, end), true)
        .files.map(({ name }) => name)
        .filter((name) => made.some((part) => part.includes(simplified(name)))),
      ...(made.some((part) => has(FILE, part)) ? [...plain.matchAll(FILE_NAME_IS)].map((match) => match[1]!) : [])
    ],
    someFile: made.some((part) => has(FILE, part)),
    run: commands.some((part) => RUN.test(part) && has(RAN_WHAT, part)),
    send: commands.some((part) => SEND.test(part) && has(SENT_WHAT, part) && !TO_ME.test(part)),
    look: commands.some((part) => LOOK.test(part) && has(LOOKED_WHERE, part))
  }
}
