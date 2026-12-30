// Pure clause splitting, quote stripping, imperative-verb matching, and negation checks for owner-said-so rules.
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type { PelagoBoundaryActionKind } from '../../../shared/ztc-bots/pelago-approval-boundary'

// Chinese & ASCII quotation spans: words inside quotes are mentions, not commands.
const INLINE_QUOTES_RE =
  /[\u201c"][^\u201d"\n]{1,120}[\u201d"]|[\u2018'][^\u2019'\n]{1,120}[\u2019']|`[^`\n]{1,120}`|\u300c[^\u300d\n]{1,120}\u300d|\u300e[^\u300f\n]{1,120}\u300f|\u300a[^\u300b\n]{1,120}\u300b/g

// Clause boundary: sentence punctuation or safe conjunctions (do not split inside "等...我再推送").
const CLAUSE_SPLIT_RE =
  /[。\uff01\uff1f\uff1b\uff0c!?;,\n]+|(?:\u7136\u540e|\u7136\u5f8c|\u5e76\u4e14|\u4e26\u4e14|\u5e76|\u4e26|\u63a5\u7740|\u63a5\u8457|\u987a\u4fbf|\u9806\u4fbf)|\b(?:and|then|but)\b/gi

// Message-level questions, uncertainty, and opinion requests.
const QUESTION_RE = new RegExp(
  [
    '[?\\uff1f]',
    '(?:\\u8981\\u4e0d\\u8981|\\u662f\\u5426|\\u80fd\\u4e0d\\u80fd|\\u53ef\\u4e0d\\u53ef\\u4ee5|\\u884c\\u4e0d\\u884c|\\u597d\\u4e0d\\u597d|\\u503c\\u4e0d\\u503c\\u5f97|\\u8be5\\u4e0d\\u8be5|\\u8a72\\u4e0d\\u8a72|\\u5e94\\u4e0d\\u5e94\\u8be5|\\u61c9\\u4e0d\\u61c9\\u8a72|\\u4f60\\u600e\\u4e48\\u770b|\\u4f60\\u600e\\u9ebc\\u770b|\\u4f60\\u89c9\\u5f97|\\u4f60\\u89ba\\u5f97|\\u4f60\\u8ba4\\u4e3a|\\u4f60\\u8a8d\\u70ba|\\u662f\\u4e0d\\u662f\\u8be5|\\u662f\\u4e0d\\u662f\\u8a72|\\u4e0d\\u786e\\u5b9a|\\u4e0d\\u78ba\\u5b9a|\\u62ff\\u4e0d\\u51c6|\\u62ff\\u4e0d\\u6e96|\\u518d\\u60f3\\u60f3|\\u518d\\u8003\\u8651|\\u518d\\u8003\\u616e|\\u518d\\u8bf4|\\u518d\\u8aaa|\\u5417|\\u55ce)',
    '\\b(?:should\\s+(?:i|we|you)|do\\s+you\\s+think|what\\s+do\\s+you\\s+think|how\\s+do\\s+i|would\\s+it\\s+be|whether\\s+to|maybe|perhaps|not\\s+sure|unsure|wonder(?:ing)?\\s+if)\\b'
  ].join('|'),
  'i'
)

// Message-level holds, review-first, draft-only, dry-run, conditional gates, and owner-self actions.
const GLOBAL_HOLD_RE = new RegExp(
  [
    // 先给我看 / 给我看 / 我看看 / 发我看看 / 发给我看 / 让我看 / 先看看 / 先审 / 先确认 / 等我... / 等测试过 / 完告诉我 / 先问我 / 之前先 / 草稿 / 模拟 / 演练 / 试跑 / 待确认 / 先放着 / 如果 / 假如 / 视情况 / 看情况 / 再决定 / 我自己来 / 我自己推 / 我自己发 / 我自己删 / 我来推 / 我来发 / 我来删 / 暂不 / 暂时不 / 暂缓 / 先缓 / 先停 / 暂停 / 禁止 / 切勿 / 切忌 / 取消 / 先别 / 先不 / 只写不发 / 只改不推 / 只做不发 / 只提交 / 只看 / 准备发布 / 发布前检查
    '(?:\\u5148\\u7ed9\\u6211\\u770b|\\u5148\\u7d66\\u6211\\u770b|\\u7ed9\\u6211\\u770b|\\u7d66\\u6211\\u770b|\\u6211\\u770b\\u770b|\\u53d1\\u6211\\u770b\\u770b|\\u767c\\u6211\\u770b\\u770b|\\u53d1\\u7ed9\\u6211\\u770b|\\u767c\\u7d66\\u6211\\u770b|\\u7ed9\\u6211\\u770b\\u770b|\\u7d66\\u6211\\u770b\\u770b|\\u8ba9\\u6211\\u770b|\\u8b93\\u6211\\u770b|\\u8ba9\\u6211\\u5148\\u770b|\\u8b93\\u6211\\u5148\\u770b|\\u5148\\u770b\\u770b|\\u5148\\u770b\\u4e00\\u773c|\\u5148\\u5ba1|\\u5148\\u5be9|\\u5148\\u786e\\u8ba4|\\u5148\\u78ba\\u8a8d|\\u7b49\\u6211\\u786e\\u8ba4|\\u7b49\\u6211\\u78ba\\u8a8d|\\u7b49\\u6211\\u6279|\\u7b49\\u6211\\u540c\\u610f|\\u7b49\\u6211\\u62cd\\u677f|\\u7b49\\u6211\\u901a\\u77e5|\\u7b49\\u6211\\u8bf4|\\u7b49\\u6211\\u8aaa|\\u7b49\\u6211\\u56de\\u590d|\\u7b49\\u6211\\u56de\\u8986|\\u7b49\\u6d4b\\u8bd5|\\u7b49\\u6e2c\\u8a66|\\u5b8c\\u544a\\u8bc9\\u6211|\\u5b8c\\u544a\\u8a34\\u6211|\\u5148\\u95ee\\u6211|\\u5148\\u554f\\u6211|\\u95ee\\u6211\\u4e00\\u58f0|\\u554f\\u6211\\u4e00\\u8072|\\u4e4b\\u524d\\u5148|\\u524d\\u5148\\u95ee|\\u524d\\u5148\\u554f|\\u524d\\u5148\\u786e\\u8ba4|\\u524d\\u5148\\u78ba\\u8a8d|\\u524d\\u7ed9\\u6211\\u770b|\\u524d\\u7d66\\u6211\\u770b|\\u8349\\u7a3f|\\u5199\\u5b8c\\u7ed9\\u6211\\u770b|\\u5beb\\u5b8c\\u7d66\\u6211\\u770b|\\u6a21\\u62df|\\u6a21\\u64ec|\\u6f14\\u7ec3|\\u6f14\\u7df4|\\u8bd5\\u8dd1|\\u8a66\\u8dd1|\\u9884\\u6f14|\\u9810\\u6f14|\\u5f85\\u786e\\u8ba4|\\u5f85\\u78ba\\u8a8d|\\u5148\\u653e\\u7740|\\u5148\\u653e\\u8457|\\u5982\\u679c|\\u5047\\u5982|\\u89c6\\u60c5\\u51b5|\\u8996\\u60c5\\u6cc1|\\u770b\\u60c5\\u51b5|\\u770b\\u60c5\\u6cc1|\\u518d\\u51b3\\u5b9a|\\u518d\\u6c7a\\u5b9a|\\u6211\\u81ea\\u5df1\\u6765|\\u6211\\u81ea\\u5df1\\u4f86|\\u6211\\u81ea\\u5df1\\u63a8|\\u6211\\u81ea\\u5df1\\u53d1|\\u6211\\u81ea\\u5df1\\u767c|\\u6211\\u81ea\\u5df1\\u5220|\\u6211\\u81ea\\u5df1\\u522a|\\u6682\\u4e0d|\\u66ab\\u4e0d|\\u6682\\u65f6\\u4e0d|\\u66ab\\u6642\\u4e0d|\\u6682\\u7f13|\\u66ab\\u7de9|\\u5148\\u7f13|\\u5148\\u7de9|\\u5148\\u505c|\\u6682\\u505c|\\u66ab\\u505c|\\u7981\\u6b62|\\u5207\\u52ff|\\u5207\\u5fcc|\\u53d6\\u6d88|\\u5148\\u522b|\\u5148\\u5225|\\u5148\\u4e0d|\\u53ea\\u5199\\u4e0d\\u53d1|\\u53ea\\u5beb\\u4e0d\\u767c|\\u53ea\\u6539\\u4e0d\\u63a8|\\u53ea\\u505a\\u4e0d\\u53d1|\\u53ea\\u505a\\u4e0d\\u767c|\\u53ea\\u63d0\\u4ea4|\\u53ea\\u770b|\\u51c6\\u5907\\u53d1\\u5e03|\\u6e96\\u5099\\u767c\\u5e03)',
    "\\b(?:show\\s+me\\s+first|let\\s+me\\s+(?:see|review|check|look|approve|confirm)|wait\\s+for\\s+(?:my\\s+)?(?:approval|confirmation|ok|go-?ahead|review)|ask\\s+me\\s+(?:first|before)|before\\s+(?:pushing|sending|publishing|deploying|deleting|paying|installing)|check\\s+with\\s+me|confirm\\s+with\\s+me|drafts?|dry[\\s-]?run|preview\\s+first|review\\s+first|until\\s+i\\s+(?:say|approve|confirm)|once\\s+i\\s+(?:approve|confirm)|after\\s+i\\s+(?:review|approve|confirm)|if\\s+(?:it\\s+)?(?:looks|seems|you\\s+think)|commit\\s+only|i\\s+will\\s+(?:push|send|publish|deploy|delete|pay|install)|i'll\\s+(?:push|send|publish|deploy|delete|pay|install)|will\\s+(?:push|send|publish|deploy|delete|pay|install)(?:\\s+it)?\\s+myself|don'?t|do\\s+not|never|not\\s+yet|hold\\s+off|hold\\s+on|refrain|cancel|without\\s+(?:sending|pushing|publishing|deploying|deleting|paying|installing))\\b"
  ].join('|'),
  'i'
)

// Safe Chinese negation particle before a verb (never mis-triggers on 分别/特别/类别/级别/区别/别人/别的/个别).
const ZH_NEG_PARTICLE =
  '(?:\\u4e0d|\\u6ca1|\\u6c92|\\u672a|\\u52ff|\\u65e0|\\u7121|(?<![\\u5206\\u7279\\u7c7b\\u985e\\u7ea7\\u7d1a\\u533a\\u5340\\u4e2a\\u500b\\u6d3e\\u5dee\\u9274\\u9451\\u8fa8\\u8bc6\\u8b58\\u79bb\\u96e2\\u544a\\u9053])(?:\\u522b|\\u5225)(?![\\u4eba\\u7684\\u5904\\u8655\\u6837\\u6a23\\u540d\\u79f0\\u7a31\\u81f4\\u626d\\u9488\\u91dd\\u5885]))'

// Optional short modal/adverb between negation particle and verb (e.g. 不要/不用/不能/先/去).
const ZH_NEG_MOD = '[\\u8981\\u7528\\u5fc5\\u9700\\u80fd\\u53ef\\u51c6\\u8bb8\\u8a31\\u5148\\u518d\\u53bb\\u4e3b\\u52a8\\u81ea\\u884c]{0,2}'

// Explicit imperative action verbs per boundary action kind (global flag added per scan).
const ACTION_VERB_SOURCES: Partial<Record<PelagoBoundaryActionKind, string>> = {
  // 推送, 推上去, 推到, 推给/推給, 传上去/傳上去, push
  git_push: '(?:\\u63a8\\u9001|\\u63a8\\u4e0a\\u53bb|\\u63a8\\u5230|\\u63a8\\u7ed9|\\u63a8\\u7d66|\\u4f20\\u4e0a\\u53bb|\\u50b3\\u4e0a\\u53bb|\\b(?:git\\s+)?push\\b)',
  // 发布/發布, 发版/發版, 上架, 公开/公開, 上传/上傳, publish, release, upload, ship
  publish: '(?:\\u53d1\\u5e03|\\u767c\\u5e03|\\u53d1\\u7248|\\u767c\\u7248|\\u4e0a\\u67b6|\\u516c\\u5f00|\\u516c\\u958b|\\u4e0a\\u4f20|\\u4e0a\\u50b3|\\b(?:publish|release|upload|ship(?:\\s+it|\\s+to)?)\\b)',
  // 部署, 上线/上線, 发布/發布, deploy, rollout, go live
  deploy: '(?:\\u90e8\\u7f72|\\u4e0a\\u7ebf|\\u4e0a\\u7dda|\\u53d1\\u5e03|\\u767c\\u5e03|\\b(?:deploy|release|roll\\s*out|go\\s+live|ship(?:\\s+it|\\s+to)?)\\b)',
  // 发给/發給, 发送给/發送給, 发送到/發送到, 发送/發送, 发出去/發出去, 发邮件/發郵件, 发信/發信, 寄给/寄給, 转给/轉給, 发过去/發過去, 发出/發出, 发到/發到, send, email, mail to, deliver, forward
  send_mail: '(?:\\u53d1\\u9001\\u7ed9|\\u767c\\u9001\\u7d66|\\u53d1\\u9001\\u5230|\\u767c\\u9001\\u5230|\\u53d1\\u7ed9|\\u767c\\u7d66|\\u53d1\\u9001|\\u767c\\u9001|\\u53d1\\u51fa\\u53bb|\\u767c\\u51fa\\u53bb|\\u53d1\\u90ae\\u4ef6|\\u767c\\u90f5\\u4ef6|\\u53d1\\u4fe1|\\u767c\\u4fe1|\\u5bc4\\u7ed9|\\u5bc4\\u7d66|\\u8f6c\\u7ed9|\\u8f49\\u7d66|\\u53d1\\u8fc7\\u53bb|\\u767c\\u904e\\u53bb|\\u53d1\\u51fa|\\u767c\\u51fa|\\u53d1\\u5230|\\u767c\\u5230|\\b(?:send(?:\\s+it|\\s+out|\\s+to)?|email|mail\\s+to|deliver|forward)\\b)',
  // 发给/發給, 发送/發送, 发出去/發出去, 发到/發到, 发飞书/發飛書, 发群里/發群裡, 发频道/發頻道, 通知, 发消息/發訊息, 发过去/發過去, 发出/發出, send, post, notify, message
  send_im: '(?:\\u53d1\\u9001\\u7ed9|\\u767c\\u9001\\u7d66|\\u53d1\\u9001\\u5230|\\u767c\\u9001\\u5230|\\u53d1\\u7ed9|\\u767c\\u7d66|\\u53d1\\u9001|\\u767c\\u9001|\\u53d1\\u51fa\\u53bb|\\u767c\\u51fa\\u53bb|\\u53d1\\u5230|\\u767c\\u5230|\\u53d1\\u98de\\u4e66|\\u767c\\u98db\\u66f8|\\u53d1\\u7fa4\\u91cc|\\u767c\\u7fa4\\u88e1|\\u53d1\\u9891\\u9053|\\u767c\\u983b\\u9053|\\u901a\\u77e5|\\u53d1\\u6d88\\u606f|\\u767c\\u8a0a\\u606f|\\u53d1\\u8fc7\\u53bb|\\u767c\\u904e\\u53bb|\\u53d1\\u51fa|\\u767c\\u51fa|\\b(?:send(?:\\s+it|\\s+out|\\s+to)?|post(?:\\s+it|\\s+to)?|notify|message|deliver)\\b)',
  web_send: '(?:\\u53d1\\u9001|\\u767c\\u9001|\\u53d1\\u7ed9|\\u767c\\u7d66|\\u53d1\\u5230|\\u767c\\u5230|\\u53d1\\u51fa\\u53bb|\\u767c\\u51fa\\u53bb|\\u63d0\\u4ea4\\u5230|\\u540c\\u6b65\\u5230|\\u63a8\\u9001|\\u53d1\\u5e03|\\u767c\\u5e03|\\u4e0a\\u4f20|\\u4e0a\\u50b3|\\b(?:send|post|submit|push|publish|upload|sync\\s+to)\\b)',
  a2a_send: '(?:\\u53d1\\u7ed9|\\u767c\\u7d66|\\u53d1\\u9001|\\u767c\\u9001|\\u4ea4\\u7ed9|\\u4ea4\\u7d66|\\u59d4\\u6d3e\\u7ed9|\\u59d4\\u6d3e\\u7d66|\\u8f6c\\u4ea4|\\u8f49\\u4ea4|\\b(?:send\\s+to|delegate\\s+to|hand\\s+(?:off|over)\\s+to)\\b)',
  service_call: '(?:\\u8c03\\u7528|\\u547c\\u53eb|\\u53d1\\u9001|\\u767c\\u9001|\\u63d0\\u4ea4|\\u540c\\u6b65|\\b(?:call|send|post|submit|sync)\\b)',
  pay: '(?:\\u4ed8\\u6b3e|\\u652f\\u4ed8|\\u4ed8\\u8d39|\\u4ed8\\u8cbb|\\u6263\\u6b3e|\\u4e0b\\u5355|\\u4e0b\\u55ae|\\u8d2d\\u4e70|\\u8cfc\\u8cb7|\\u5145\\u503c|\\u7eed\\u8d39|\\u7e8c\\u8cbb|\\u7ed3\\u8d26|\\u7d50\\u5e33|\\u4e70\\u5355|\\u8cb7\\u55ae|\\b(?:pay|purchase|buy|charge|subscribe|checkout|spend|bill)\\b)',
  lasting_delete: '(?:\\u5220\\u9664|\\u522a\\u9664|\\u5220\\u6389|\\u522a\\u6389|\\u5f7b\\u5e95\\u5220|\\u5fb9\\u5e95\\u522a|\\u6c38\\u4e45\\u5220|\\u6c38\\u4e45\\u522a|\\u76f4\\u63a5\\u5220|\\u76f4\\u63a5\\u522a|\\u6e05\\u7a7a|\\u6e05\\u9664|\\u6e05\\u7406\\u6389|\\u79fb\\u9664|\\u9500\\u6bc1|\\u92b7\\u6bc0|\\u4e22\\u5f03|\\u4e1f\\u68c4|\\b(?:delete|remove|rm|wipe|purge|erase|drop|clear\\s+out|discard)\\b)',
  install_package: '(?:\\u5b89\\u88c5|\\u5b89\\u88dd|\\u88c5\\u4e0a|\\u88dd\\u4e0a|\\u88c5\\u4e00\\u4e0b|\\u88dd\\u4e00\\u4e0b|\\u5f15\\u5165|\\u5347\\u7ea7|\\u5347\\u7d1a|\\b(?:install|add\\s+package|upgrade)\\b)',
  system_change: '(?:\\u91cd\\u542f|\\u91cd\\u555f|\\u505c\\u6b62|\\u6740\\u6389|\\u6bba\\u6389|\\u5173\\u95ed\\u8fdb\\u7a0b|\\u95dc\\u9589\\u884c\\u7a0b|\\b(?:restart|stop|kill)\\b)'
}

// Short verb stems for negation checks ("不推", "不发", "不删", "勿推送", "no push").
const ACTION_NEG_STEMS: Partial<Record<PelagoBoundaryActionKind, string>> = {
  git_push: '(?:\\u63a8|\\u4f20|\\u50b3|\\bpush(?:ing)?\\b)',
  publish: '(?:\\u53d1\\u5e03|\\u767c\\u5e03|\\u53d1\\u7248|\\u767c\\u7248|\\u4e0a\\u67b6|\\u4e0a\\u4f20|\\u4e0a\\u50b3|\\b(?:publish|release|upload|ship)\\b)',
  deploy: '(?:\\u90e8\\u7f72|\\u4e0a\\u7ebf|\\u4e0a\\u7dda|\\u53d1\\u5e03|\\u767c\\u5e03|\\b(?:deploy|release|roll\\s*out)\\b)',
  send_mail: '(?:\\u53d1|\\u767c|\\u5bc4|\\u8f6c\\u7ed9|\\u8f49\\u7d66|\\b(?:send(?:ing)?|email(?:ing)?|mail|deliver|forward)\\b)',
  send_im: '(?:\\u53d1|\\u767c|\\u901a\\u77e5|\\b(?:send(?:ing)?|post(?:ing)?|notify|message)\\b)',
  web_send: '(?:\\u53d1|\\u767c|\\u63d0\\u4ea4|\\u63a8|\\u4e0a\\u4f20|\\u4e0a\\u50b3|\\b(?:send|post|submit|push|publish|upload)\\b)',
  a2a_send: '(?:\\u53d1|\\u767c|\\u4ea4\\u7ed9|\\u4ea4\\u7d66|\\u59d4\\u6d3e|\\u8f6c\\u4ea4|\\u8f49\\u4ea4|\\b(?:send|delegate|hand\\s+(?:off|over))\\b)',
  service_call: '(?:\\u8c03\\u7528|\\u547c\\u53eb|\\u53d1|\\u767c|\\u63d0\\u4ea4|\\b(?:call|send|post|submit)\\b)',
  pay: '(?:\\u4ed8|\\u652f\\u4ed8|\\u6263\\u6b3e|\\u4e0b\\u5355|\\u4e0b\\u55ae|\\u8d2d\\u4e70|\\u8cfc\\u8cb7|\\u5145\\u503c|\\u7eed\\u8d39|\\u7e8c\\u8cbb|\\b(?:pay|purchase|buy|charge|subscribe|checkout)\\b)',
  lasting_delete: '(?:\\u5220|\\u522a|\\u6e05\\u7a7a|\\u6e05\\u9664|\\u79fb\\u9664|\\u9500\\u6bc1|\\u92b7\\u6bc0|\\u4e22\\u5f03|\\u4e1f\\u68c4|\\b(?:delete|remove|rm|wipe|purge|erase|drop|discard)\\b)',
  install_package: '(?:\\u5b89\\u88c5|\\u5b89\\u88dd|\\u88c5|\\u88dd|\\u5f15\\u5165|\\u5347\\u7ea7|\\u5347\\u7d1a|\\b(?:install|upgrade)\\b)',
  system_change: '(?:\\u91cd\\u542f|\\u91cd\\u555f|\\u505c\\u6b62|\\u6740|\\u6bba|\\u5173\\u95ed|\\u95dc\\u9589|\\b(?:restart|stop|kill)\\b)'
}

// Non-imperative prefixes within the same clause before an action verb.
const NON_IMPERATIVE_BEFORE_RE = new RegExp(
  [
    // 上次/昨天/前天/之前/以前/已经/刚/为什么/为何/怎么/如何/准备/打算/计划/我自己/我来/我再/客户/他们/别人/对方/被/曾经/统计/检查/看看/讲/解释/写个/写一段/关于
    '(?:\\u4e0a\\u6b21|\\u6628\\u5929|\\u524d\\u5929|\\u4e4b\\u524d|\\u4ee5\\u524d|\\u5df2\\u7ecf|\\u5df2\\u7d93|\\u521a|\\u525b|\\u4e3a\\u4ec0\\u4e48|\\u70ba\\u4ec0\\u9ebc|\\u4e3a\\u4f55|\\u70ba\\u4f55|\\u600e\\u4e48|\\u600e\\u9ebc|\\u5982\\u4f55|\\u51c6\\u5907|\\u6e96\\u5099|\\u6253\\u7b97|\\u8ba1\\u5212|\\u8a08\\u5283|\\u6211\\u81ea\\u5df1|\\u6211\\u6765|\\u6211\\u4f86|\\u6211\\u518d|\\u5ba2\\u6237|\\u5ba2\\u6236|\\u4ed6\\u4eec|\\u4ed6\\u5011|\\u522b\\u4eba|\\u5225\\u4eba|\\u5bf9\\u65b9|\\u5c0d\\u65b9|\\u88ab|\\u66fe\\u7ecf|\\u66fe\\u7d93|\\u7edf\\u8ba1|\\u7d71\\u8a08|\\u68c0\\u67e5|\\u6aa2\\u67e5|\\u770b\\u770b|\\u8bb2|\\u8b1b|\\u89e3\\u91ca|\\u89e3\\u91cb|\\u5199\\u4e2a|\\u5beb\\u500b|\\u5199\\u4e00\\u6bb5|\\u5beb\\u4e00\\u6bb5|\\u5173\\u4e8e|\\u95dc\\u65bc)',
    '(?:^|\\s)\\b(?:the|a|an|last|this|that|previous|how|why|what|when|where|who|which|whether|explain|describe|about|ready\\s+to|about\\s+to|plan(?:ning)?\\s+to|prepar(?:e|ing)\\s+to|was|were|has\\s+been|had\\s+been|did|summarize|check|fix|update|i\\s+will|i\'ll)\\b[^a-z0-9]*$'
  ].join('|'),
  'i'
)

// Also reject clauses that begin with English question/explanation starters even with words between starter and verb.
const EN_NON_IMPERATIVE_CLAUSE_RE =
  /\b(?:how\s+do\s+i|how\s+to|why\s+(?:did|does|is|was|can't|won't)|explain\s+what|what\s+.*?\s+does|summarize\s+what|the\s+last|fix\s+the|update\s+the|draft\s+a)\b/i

// Non-imperative suffixes immediately following an action verb.
const NON_IMPERATIVE_AFTER_RE = new RegExp(
  [
    // 的/了/过/失败/成功/报错/异常/按钮/功能/说明/流程/脚本/记录/日志/次数/教程/文档/指南/前/之前/时/时候/不了/不到/不出/不行/线/键/我/来/给我/给我们
    '^(?:\\u7684|\\u4e86|\\u8fc7|\\u904e|\\u5931\\u8d25|\\u5931\\u6557|\\u6210\\u529f|\\u62a5\\u9519|\\u5831\\u932f|\\u5f02\\u5e38|\\u7570\\u5e38|\\u6309\\u94ae|\\u6309\\u9215|\\u529f\\u80fd|\\u8bf4\\u660e|\\u8aaa\\u660e|\\u6d41\\u7a0b|\\u811a\\u672c|\\u8173\\u672c|\\u8bb0\\u5f55|\\u8a18\\u9304|\\u65e5\\u5fd7|\\u65e5\\u8a8c|\\u6b21\\u6570|\\u6b21\\u6578|\\u6559\\u7a0b|\\u6587\\u6863|\\u6587\\u6a94|\\u6307\\u5357|\\u524d|\\u4e4b\\u524d|\\u65f6|\\u6642|\\u4e0d\\u4e86|\\u4e0d\\u5230|\\u4e0d\\u51fa|\\u4e0d\\u884c|\\u7ebf|\\u7dda|\\u952e|\\u9375|\\u6211|\\u6765|\\u4f86|\\u7ed9\\u6211|\\u7d66\\u6211)',
    '^\\s+(?:failed|button|feature|script|logs?|history|count|guide|tutorial|notes?|docs?|flow|pipeline|before|me|us|myself)\\b'
  ].join('|'),
  'i'
)

const DIRECT_NEG_BEFORE_END_RE = new RegExp(
  `(?:${ZH_NEG_PARTICLE}${ZH_NEG_MOD}|\\b(?:no|not|never|don't|do\\s+not|without|won't|will\\s+not|cannot|can't)\\s+)$`,
  'i'
)

/** Removes fenced code blocks and markdown blockquotes so pasted content never triggers approval. */
export function stripQuotedAndCodeBlocks(text: string): string {
  const withoutFences = text.replace(/```[\s\S]*?```/g, ' ')
  return withoutFences
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join('\n')
    .trim()
}

/** Strips inline quoted text ("...", “...”, 「...」, `...`) so mentioned words never count as commands. */
export function stripInlineQuotes(text: string): string {
  return text.replace(INLINE_QUOTES_RE, ' ')
}

export function splitIntoClauses(text: string): string[] {
  return text
    .split(CLAUSE_SPLIT_RE)
    .map((part) => part.trim())
    .filter(Boolean)
}

/** True when a message contains a message-level question, hold, or prohibition that blocks approval. */
export function hasNegationOrHoldOrQuestion(
  text: string,
  actionKind?: PelagoBoundaryActionKind
): boolean {
  const unquoted = stripInlineQuotes(text)
  if (QUESTION_RE.test(unquoted) || GLOBAL_HOLD_RE.test(unquoted)) {
    return true
  }
  const stem = actionKind
    ? ACTION_NEG_STEMS[actionKind]
    : Object.values(ACTION_NEG_STEMS).filter(Boolean).join('|')
  if (!stem) {
    return false
  }
  const negActionRe = new RegExp(
    `(?:${ZH_NEG_PARTICLE}${ZH_NEG_MOD}\\s*(?:${stem})|\\b(?:no|not|never|without)\\s+(?:\\w+\\s+){0,1}(?:${stem}))`,
    'i'
  )
  return negActionRe.test(unquoted)
}

/** True when at least one clause contains an imperative (non-negated, non-nominal, non-past) verb for `actionKind`. */
export function hasImperativeActionClause(
  text: string,
  actionKind: PelagoBoundaryActionKind
): boolean {
  const source = ACTION_VERB_SOURCES[actionKind]
  if (!source) {
    return false
  }
  const unquoted = stripInlineQuotes(text)
  const clauses = splitIntoClauses(unquoted)
  const verbRe = new RegExp(source, 'gi')
  for (const clause of clauses) {
    if (EN_NON_IMPERATIVE_CLAUSE_RE.test(clause)) {
      continue
    }
    verbRe.lastIndex = 0
    for (const match of clause.matchAll(verbRe)) {
      const start = match.index ?? 0
      const end = start + match[0].length
      const before = clause.slice(0, start)
      const after = clause.slice(end)
      if (DIRECT_NEG_BEFORE_END_RE.test(before)) {
        continue
      }
      if (NON_IMPERATIVE_BEFORE_RE.test(before)) {
        continue
      }
      if (NON_IMPERATIVE_AFTER_RE.test(after)) {
        continue
      }
      return true
    }
  }
  return false
}
