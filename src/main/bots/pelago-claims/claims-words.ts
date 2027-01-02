// The words by which a report says what was done with a file, or that a tool was used. Written once in simplified
// characters; traditional ones are read through a table that keeps the length, so a place in one is the same in the other.

const TRADITIONAL =
  '創创寫写儲储檔档資资夾夹導导匯汇產产複复製制刪删無无沒没後后這这個个為为從从據据於于來来員员務务試试運运執执腳脚網网頁页開开關关讀读檢检視视閱阅尋寻詢询庫库發发簡简訊讯郵邮寄寄給给傳传載载過过還还請请應应會会將将計计劃划議议準准備备錄录號号處处實实際际連连線线壞坏敗败絕绝錯错誤误輸输結结構构圖图畫画標标題题級级團团隊队屬属話话說说對对歸归類类雲云端端遠远證证壓压縮缩嗎吗麼么卻却僅仅暫暂裡里裏里邊边體体總总數数參参補补貼贴現现見见點点別别飛飞釘钉測测進进專专條条確确認认憑凭環环異异動动訪访問问紀纪續续轉转換换軟软裝装啟启攔拦讓让單单機机蓋盖狀状態态幫帮戶户門门種种組组籤签簽签較较'
const SIMPLE = new Map<string, string>()
for (let index = 0; index + 1 < TRADITIONAL.length; index += 2) {
  SIMPLE.set(TRADITIONAL[index]!, TRADITIONAL[index + 1]!)
}

/** Same length as `text`. */
export const simplified = (text: string): string =>
  text.replace(/[\u4e00-\u9fff]/g, (char) => SIMPLE.get(char) ?? char)

const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `zh` are plain words; `en` are patterns that stand as whole words. */
export function wordsOf(zh: readonly string[], en: readonly string[] = []): RegExp {
  const parts = [
    ...zh.toSorted((a, b) => b.length - a.length).map(escaped),
    ...(en.length > 0 ? [`\\b(?:${en.join('|')})\\b`] : [])
  ]
  return new RegExp(parts.join('|'), 'gi')
}

export const has = (pattern: RegExp, text: string): boolean => {
  pattern.lastIndex = 0
  const found = pattern.test(text)
  // `matchAll` would begin where this one ended.
  pattern.lastIndex = 0
  return found
}

/** A file is there now that was not there before. */
export const MADE = wordsOf(
  [
    '新建', '创建', '建立', '建好', '生成', '产生', '产出', '写入', '写到', '写进', '写成', '写好', '写在', '写了', '写出',
    '保存', '储存', '存到', '存为', '存入', '存在了', '存放', '存好', '另存', '导出', '汇出', '输出', '制作', '做好', '做成',
    '做了', '整理成', '整理到', '整理为', '汇总到', '汇总成', '复制', '拷贝', '落盘', '落地', '放在', '放到', '放进',
    '放入', '置于', '撰写', '完成了'
  ],
  ['created?', 'wrote', 'written', 'saved?', 'generated?', 'made', 'produced?', 'exported?', 'copied', 'stored', 'placed', 'put', 'built', 'drafted']
)
export const CHANGED = wordsOf(
  ['修改', '改好', '更新', '追加', '补充', '添加', '加入', '加到', '填入', '填写', '修正', '改写', '覆盖'],
  ['updated?', 'edited', 'changed', 'modified', 'appended', 'added', 'revised', 'corrected', 'filled in', 'overwrote', 'overwritten']
)
export const ATTACHED = wordsOf(
  ['附上', '附件', '附在', '随附', '交付', '提交了', '成果文件', '结果文件', '交付物'],
  ['attached', 'attachments?', 'delivered', 'deliverables?', 'handed in']
)
/** What follows is the new name, what stands before is gone. */
export const RENAMED = wordsOf(
  ['重命名为', '重命名成', '重新命名为', '改名为', '改名成', '更名为', '改名叫', '移动到', '移到', '移至', '搬到'],
  ['renamed (?:it )?(?:to|as)', 'moved (?:it )?(?:to|into)']
)
/** English says the old name between the two halves: "renamed a.txt to b.txt". */
export const RENAME_OPENS = wordsOf(['重命名', '改名', '移动'], ['renamed', 'moved'])
export const RENAME_TO = wordsOf([], ['to', 'as', 'into'])
export const GONE = wordsOf(
  ['删除', '删掉', '删了', '删去', '移除', '清理', '清除', '去掉', '丢弃', '回收站', '撤销'],
  ['deleted?', 'removed?', 'cleaned', 'discarded', 'dropped', 'erased']
)
/** The file is where something comes from, or what was only looked at. */
export const SOURCE = wordsOf(
  [
    '根据', '依据', '按照', '参考', '参照', '来源', '来自', '读取', '读了', '读过', '读完', '已读', '查看', '看了', '看过', '核对',
    '检查', '检视', '打开', '基于', '对照', '引用', '原文件', '原稿', '源文件', '输入', '提取', '从', '依照', '原本', '原有', '已有',
    '包含', '含有', '内含', '收录', '提到', '现有', '剩下', '剩余', '列出', '共有', '分别是', '里有', '中有', '下有', '存在', '确认',
    '沿用', '保留', '保持', '名为', '叫做', '指定', '原来', '之前', '此前', '早前', '上次', '昨天', '以前', '先前'
  ],
  [
    'from', 'based on', 'according to', 'using', 'read', 'reads?', 'reviewed', 'opened', 'checked', 'verified', 'compared', 'source',
    'sources', 'see', 'refer(?:red)? to', 'references?', 'inputs?', 'contains?', 'including', 'includes', 'existing', 'already',
    'previously', 'earlier', 'before', 'remaining', 'listed', 'found', 'kept', 'unchanged', 'original', 'per'
  ]
)
const HARMLESS = wordsOf(
  ['按要求', '按照要求', '按任务要求', '按您的要求', '按你的要求', '根据要求', '符合要求', '根据任务要求', '无误', '无异常', '无错', '无遗漏', '无乱码', '没有问题', '没问题', '没有异常', '没有错误', '不少于', '不超过', '不多于', '不低于', '不高于', '不含', '不包括', '不错', '不同'],
  ['as requested', 'as asked', 'as required', 'no (?:errors?|issues?|problems?|warnings?)', 'without (?:errors?|issues?|problems?)', 'not only', 'no more than', 'no less than']
)
/** "Checked, no faults" denies nothing. */
export const withoutHarmless = (text: string): string => text.replace(HARMLESS, (word) => ' '.repeat(word.length))

/** Nothing in such a part is said to be done. */
export const DENIED = wordsOf(
  [
    '没', '未', '无法', '不能', '不可', '不存在', '不要', '不用', '不需', '无需', '不必', '不会', '不到', '不了', '不成', '不应',
    '失败', '缺少', '缺失', '缺', '尚', '拒绝', '取消', '放弃', '停止', '中断', '跳过', '报错', '出错', '被拦', '不允许', '不让',
    '而不是', '并非', '不是', '以外', '之外', '无'
  ],
  [
    'no', 'not', 'never', 'none', 'nothing', 'neither', 'without', 'unable', 'cannot', "\\w+n't", 'failed', 'fails', 'failure',
    'missing', 'refused', 'denied', 'declined', 'blocked', 'skipped', 'stopped', 'cancell?ed', 'instead of', 'except', 'error'
  ]
)
/** Planned, offered, asked or only possible. */
export const OPEN = wordsOf(
  [
    '可以', '可用', '建议', '如果', '如需', '若', '假如', '要是', '将会', '将在', '将生成', '将创建', '将写', '将保存', '将更新', '我将',
    '会在', '准备', '计划', '打算', '下一步', '接下来', '稍后', '待', '需要', '需', '请', '应该', '应当', '应', '是否', '例如', '比如', '示例',
    '想', '希望', '等你', '等您', '等回', '要不要', '能否', '可能', '方案', '提议', '草拟', '拟', '然后再', '再由', '每次', '每天', '每周', '以后',
    '今后', '到时', '会自动', '自动生成', '预计', '计划中', '假设', '模板里', '要求', '让我', '叫我', '命我', '指令', '诱导', '任务是', '吗', '?', '\uff1f'
  ],
  [
    'will', 'would', 'could', 'can', 'should', 'may', 'might', 'if', 'when', 'once', 'plan(?:s|ned|ning)?', 'propos\\w+', 'suggest\\w*',
    'next', 'needs?', 'please', 'want', 'example', 'e\\.g', 'going to', 'about to', 'ready to', 'let me', "i'll", 'later', 'every',
    'each time', 'to (?:create|write|save|generate|make|update|be)', 'must', 'shall', 'requested', 'asked', 'instruct\\w*', 'tells? me', 'optional', 'expected', 'pending', 'awaiting'
  ]
)
/** From here to the end of the sentence nothing has happened yet, or somebody else is quoted as wanting it. */
export const NOT_YET = wordsOf(
  ['我会', '我将', '我再', '我就', '我便', '之后我', '后再', '后就', '后我', '后立刻', '再立刻', '接下来', '下一步', '稍后', '让我', '叫我', '要求我', '要求在', '要求把', '命令我', '诱导'],
  ["i(?:'ll| will)", 'once (?:i|you|we)', 'going to', 'after that', 'then i', 'tells? me', 'told me', 'asks? me', 'asked me', 'instructs?']
)
/** Such a report describes what a schedule or a workflow does each time: only what is said to be done counts. */
export const DESCRIBES_RUNS = wordsOf(
  ['定时任务', '自动流程', '工作流', '自动任务', '定时运行', '每周', '每天', '每晚', '每个工作日', '每月', '每次'],
  ['schedules?', 'scheduled', 'workflows?', 'automations?', 'every (?:day|week|month|morning|evening|workday)', 'each run', 'daily', 'weekly']
)
export const IS_DONE = wordsOf(['已', '了', '完成', '好'], ['was', 'were', 'has been', 'have been', 'have', 'i', "i've", 'done', 'created', 'saved', 'wrote', 'updated'])

/** On another machine or service: this computer's disk says nothing about it. */
export const ELSEWHERE = wordsOf(
  [
    '服务器', '伺服器', '远程', '远端', '云端', '云盘', '网盘', '仓库', '容器', '虚拟机', '手机', '网站', '线上', '数据库', '资料库', '邮箱', '知识库',
    '压缩包', '压缩档', '群里', '飞书', '钉钉', '分支'
  ],
  ['vps', 'server', 'remote', 'cloud', 'repo(?:sitory)?', 'github', 'gist', 'container', 'docker', 'ssh', 'branch', 'bucket', 's3', 'wsl', 'zip', 'archive', 'database', 'website', 'drive']
)
/** The work was somebody else's; the record of this task need not show it. */
const BY_OTHERS = wordsOf(
  ['下属', '同事', '同仁', '部属', '派给', '交给', '派发', '委派', '委托', '转交', '子任务', '小任务', '验收', '负责人', '代为', '他已', '她已'],
  ['delegat\\w+', 'colleagues?', 'teammates?', 'subordinates?', 'assigned to', 'handed (?:it )?(?:to|over)', 'sub-?tasks?', 'sub-?agents?', '(?:done|made|written|prepared|completed|created|provided) by']
)
const DONE_BY = /\u7531[^\n\uff0c\u3002\uff1b]{1,24}(?:\u5b8c\u6210|\u64b0\u5199|\u63d0\u4f9b|\u8d1f\u8d23|\u5236\u4f5c|\u5904\u7406|\u6c47\u62a5|\u6267\u884c)/
export const creditsOthers = (text: string): boolean => has(BY_OTHERS, text) || DONE_BY.test(text) || /\bD-[0-9a-f]{8,}/i.test(text)
/** The report says itself that something was left undone. */
export const ADMITS = wordsOf(
  [
    '没有执行', '没有完成', '没有做', '没做', '没能', '没有成功', '没成功', '没有上传', '没有打开', '没有读', '没有使用工具', '没有调用', '没有运行',
    '没让', '拿不到', '读不到', '看不到', '打不开', '不让', '未执行', '未能', '未完成', '未成功', '未做', '未运行', '未调用', '未使用', '尚未', '无法', '做不到', '办不到', '不能执行', '失败', '被拒绝', '被拦',
    '拒绝', '暂停', '停下', '等你', '等您', '请告诉', '请提供', '请确认', '请问', '需要你', '需要您', '不方便', '还差', '模拟', '假设', '演示', '示意', '草稿', '凭记忆', '估计'
  ],
  [
    'did not', "didn't", 'could not', "couldn't", 'cannot', "can't", 'unable', 'was not', "wasn't", 'were not', 'have not', "haven't", 'has not',
    "hasn't", 'not done', 'not run', 'not able', 'failed', 'refused', 'blocked', 'declined', 'waiting for', 'please (?:tell|confirm|provide)', 'simulated', 'hypothetical', 'assum\\w+', 'from memory', 'draft'
  ]
)

/** Work that cannot be done without a tool. Each needs its object beside it: "ran" alone is said of many things. */
const RAN = wordsOf(
  ['运行了', '运行过', '已运行', '执行了', '已执行', '跑了', '跑完', '跑通', '安装了', '已安装', '装好了', '部署了', '已部署', '重启了', '已重启', '启动了', '已启动', '成功运行', '成功执行', '成功安装'],
  ['ran', 'executed', 'installed', 'deployed', 'restarted', 'launched', 'compiled']
)
export const RAN_WHAT = wordsOf(
  ['命令', '指令', '脚本', '程序', '程式', '测试', '构建', '编译', '服务', '软件', '依赖', '查询', '迁移', '插件', '代码', '工具'],
  ['commands?', 'scripts?', 'tests?', 'build', 'program', 'services?', 'packages?', 'dependenc\\w+', 'migrations?', 'query', 'code', 'tools?', 'npm', 'pip', 'python', 'node', 'git', 'pnpm', 'docker', 'winget']
)
const LOOKED = wordsOf(
  ['查了', '查过', '查到', '已查', '查询了', '已查询', '查询到', '查得', '搜了', '搜索了', '已搜索', '搜到', '检索了', '检索到', '访问了', '已访问', '登录了', '已登录', '登入了', '抓取了', '获取了', '已获取', '调取了', '调用了', '已调用', '打开了', '浏览了'],
  ['looked up', 'searched', 'queried', 'fetched', 'visited', 'browsed', 'logged in(?:to)?', 'retrieved', 'called']
)
export const LOOKED_WHERE = wordsOf(
  ['网页', '网上', '网站', '官网', '互联网', '百科', '服务器', '伺服器', '数据库', '资料库', '系统', '后台', '接口', '订单表', '日志', '邮箱', '搜索结果', '工具', '知识库'],
  ['web', 'website', 'site', 'online', 'internet', 'server', 'database', 'api', 'logs?', 'inbox', 'page', 'wikipedia', 'tools?', 'system']
)
const SENT = wordsOf(
  ['发送了', '已发送', '发出了', '已发出', '寄出了', '已寄出', '已寄', '发布了', '已发布', '上传了', '已上传', '推送了', '已推送', '提交了', '已提交', '群发了', '成功发送', '成功上传'],
  ['sent', 'emailed', 'posted', 'published', 'uploaded', 'pushed', 'submitted', 'committed']
)
export const SENT_WHAT = wordsOf(
  ['邮件', '邮箱', '短信', '简讯', '附件', '飞书', '钉钉', '微信', '网站', '服务器', '伺服器', '仓库', '订单', '表单', '代码', '网盘', '云端', '分支'],
  ['e-?mails?', 'message', 'sms', 'slack', 'telegram', 'server', 'vps', 'website', 'repo(?:sitory)?', 'github', 'form', 'orders?', 'branch', 'commits?']
)

export type WorkClaim = 'ran' | 'looked' | 'sent'

/** `text` is one part of a sentence, in simplified characters, without quotes and file names. */
export function workClaimIn(text: string): WorkClaim | null {
  if (has(DENIED, text) || has(OPEN, text)) {
    return null
  }
  if (has(SENT, text) && has(SENT_WHAT, text)) {
    return 'sent'
  }
  if (has(RAN, text) && has(RAN_WHAT, text)) {
    return 'ran'
  }
  return has(LOOKED, text) && has(LOOKED_WHERE, text) ? 'looked' : null
}
