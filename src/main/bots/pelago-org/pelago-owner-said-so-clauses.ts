// Message-level guards (questions, holds, deferrals, conditionals, target exclusions), quote masking, and smart clause splitting.
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type { PelagoBoundaryActionKind } from '../../../shared/ztc-bots/pelago-approval-boundary'

// Inline quoted spans: unwrapped only when the quoted content matches a concrete target token, otherwise masked.
const INLINE_QUOTES_RE =
  /[\u201c"]([^\u201d"\n]{1,120})[\u201d"]|[\u2018']([^\u2019'\n]{1,120})[\u2019']|`([^`\n]{1,120})`|\u300c([^\u300d\n]{1,120})\u300d|\u300e([^\u300f\n]{1,120})\u300f|\u300a([^\u300b\n]{1,120})\u300b/g

export const QUOTED_PLACEHOLDER = '\uE002Q\uE002'

// Message-level questions, uncertainty, and opinion requests.
const QUESTION_RE = new RegExp(
  [
    '[?\\uff1f]',
    '(?:\\u8981\\u4e0d\\u8981|\\u662f\\u5426(?!\\u4e00\\u6837|\\u4e00\\u6a23|\\u76f8\\u540c|\\u4e00\\u81f4|\\u6210\\u529f|\\u6b63\\u786e|\\u6b63\\u78ba)|\\u80fd\\u4e0d\\u80fd|\\u53ef\\u4e0d\\u53ef\\u4ee5|\\u884c\\u4e0d\\u884c|\\u597d\\u4e0d\\u597d|\\u503c\\u4e0d\\u503c\\u5f97|\\u8be5\\u4e0d\\u8be5|\\u8a72\\u4e0d\\u8a72|\\u5e94\\u4e0d\\u5e94\\u8be5|\\u61c9\\u4e0d\\u61c9\\u8a72|\\u4f60\\u600e\\u4e48\\u770b|\\u4f60\\u600e\\u9ebc\\u770b|\\u4f60\\u89c9\\u5f97|\\u4f60\\u89ba\\u5f97|\\u4f60\\u8ba4\\u4e3a|\\u4f60\\u8a8d\\u70ba|\\u662f\\u4e0d\\u662f\\u8be5|\\u662f\\u4e0d\\u662f\\u8a72|\\u4e0d\\u786e\\u5b9a|\\u4e0d\\u78ba\\u5b9a|\\u62ff\\u4e0d\\u51c6|\\u62ff\\u4e0d\\u6e96|\\u518d\\u60f3\\u60f3|\\u518d\\u8003\\u8651|\\u518d\\u8003\\u616e|\\u518d\\u8bf4|\\u518d\\u8aaa|\\u5417|\\u55ce)',
    '\\b(?:should\\s+(?:i|we|you)|do\\s+you\\s+think|what\\s+do\\s+you\\s+think|how\\s+do\\s+i|would\\s+it\\s+be|whether\\s+to|maybe|perhaps|not\\s+sure|unsure|wonder(?:ing)?\\s+if)\\b'
  ].join('|'),
  'i'
)

// Holds, review-first, draft-only, dry-run, owner-self, reported speech/examples, and explicit prohibitions.
const GLOBAL_HOLD_RE = new RegExp(
  [
    '(?:\\u5148\\u7ed9\\u6211\\u770b|\\u5148\\u7d66\\u6211\\u770b|\\u7ed9\\u6211\\u770b|\\u7d66\\u6211\\u770b|\\u6211\\u770b\\u770b|\\u53d1\\u6211\\u770b\\u770b|\\u767c\\u6211\\u770b\\u770b|\\u53d1\\u7ed9\\u6211\\u770b|\\u767c\\u7d66\\u6211\\u770b|\\u7ed9\\u6211\\u770b\\u770b|\\u7d66\\u6211\\u770b\\u770b|\\u8ba9\\u6211\\u770b|\\u8b93\\u6211\\u770b|\\u8ba9\\u6211\\u5148\\u770b|\\u8b93\\u6211\\u5148\\u770b|\\u5148\\u770b\\u770b|\\u5148\\u770b\\u4e00\\u773c|\\u5148\\u5ba1|\\u5148\\u5be9|\\u5148\\u786e\\u8ba4|\\u5148\\u78ba\\u8a8d|\\u7b49\\u6211\\u786e\\u8ba4|\\u7b49\\u6211\\u78ba\\u8a8d|\\u7b49\\u6211\\u6279|\\u7b49\\u6211\\u540c\\u610f|\\u7b49\\u6211\\u62cd\\u677f|\\u7b49\\u6211\\u901a\\u77e5|\\u7b49\\u6211\\u8bf4|\\u7b49\\u6211\\u8aaa|\\u7b49\\u6211\\u56de\\u590d|\\u7b49\\u6211\\u56de\\u8986|\\u7b49\\u6d4b\\u8bd5|\\u7b49\\u6e2c\\u8a66|\\u5148\\u95ee\\u6211|\\u5148\\u554f\\u6211|\\u95ee\\u6211\\u4e00\\u58f0|\\u554f\\u6211\\u4e00\\u8072|\\u95ee\\u4f60|\\u554f\\u4f60|\\u4e4b\\u524d\\u5148|\\u524d\\u5148\\u95ee|\\u524d\\u5148\\u554f|\\u524d\\u5148\\u786e\\u8ba4|\\u524d\\u5148\\u78ba\\u8a8d|\\u524d\\u7ed9\\u6211\\u770b|\\u524d\\u7d66\\u6211\\u770b|\\u8349\\u7a3f|\\u5199\\u5b8c\\u7ed9\\u6211\\u770b|\\u5beb\\u5b8c\\u7d66\\u6211\\u770b|\\u6a21\\u62df|\\u6a21\\u64ec|\\u6f14\\u7ec3|\\u6f14\\u7df4|\\u8bd5\\u8dd1|\\u8a66\\u8dd1|\\u9884\\u6f14|\\u9810\\u6f14|\\u5f85\\u786e\\u8ba4|\\u5f85\\u78ba\\u8a8d|\\u5148\\u653e\\u7740|\\u5148\\u653e\\u8457|\\u6211\\u81ea\\u5df1\\u6765|\\u6211\\u81ea\\u5df1\\u4f86|\\u6211\\u81ea\\u5df1\\u63a8|\\u6211\\u81ea\\u5df1\\u53d1|\\u6211\\u81ea\\u5df1\\u767c|\\u6211\\u81ea\\u5df1\\u5220|\\u6211\\u81ea\\u5df1\\u522a|\\u6211\\u6765\\u63a8|\\u6211\\u4f86\\u63a8|\\u6211\\u6765\\u53d1|\\u6211\\u4f86\\u767c|\\u6211\\u6765\\u5220|\\u6211\\u4f86\\u522a|\\u6682\\u4e0d|\\u66ab\\u4e0d|\\u6682\\u65f6\\u4e0d|\\u66ab\\u6642\\u4e0d|\\u6682\\u7f13|\\u66ab\\u7de9|\\u5148\\u7f13|\\u5148\\u7de9|\\u5148\\u505c|\\u6682\\u505c|\\u66ab\\u505c|\\u7981\\u6b62|\\u5207\\u52ff|\\u5207\\u5fcc|\\u53d6\\u6d88|\\u5148\\u522b|\\u5148\\u5225|\\u5148\\u4e0d|\\u53ea\\u5199\\u4e0d\\u53d1|\\u53ea\\u5beb\\u4e0d\\u767c|\\u53ea\\u6539\\u4e0d\\u63a8|\\u53ea\\u505a\\u4e0d\\u53d1|\\u53ea\\u505a\\u4e0d\\u767c|\\u53ea\\u63d0\\u4ea4|\\u53ea\\u770b|\\u51c6\\u5907\\u53d1\\u5e03|\\u6e96\\u5099\\u767c\\u5e03|(?:\\u5ba2\\u6237|\\u5ba2\\u6236|\\u540c\\u4e8b|\\u4ed6|\\u5979|\\u4ed6\\u4eec|\\u4ed6\\u5011|\\u6709\\u4eba)\\u8bf4|(?:\\u5ba2\\u6237|\\u5ba2\\u6236|\\u540c\\u4e8b|\\u4ed6|\\u5979|\\u4ed6\\u4eec|\\u4ed6\\u5011|\\u6709\\u4eba)\\u8aaa|(?:\\u6bd4\\u5982|\\u4f8b\\u5982|\\u793a\\u4f8b|\\u4f8b\\u5b50|\\u6587\\u6863\\u91cc\\u5199|\\u6587\\u6a94\\u88e1\\u5beb|\\u6587\\u6848|\\u529f\\u80fd\\u8bbe\\u8ba1|\\u529f\\u80fd\\u8a2d\\u8a08|\\u9700\\u6c42\\u8bf4\\u660e|\\u9700\\u6c42\\u8aaa\\u660e)\\s*[\\uff1a:])',
    "\\b(?:show\\s+me\\s+first|let\\s+me\\s+(?:see|review|check|look|approve|confirm)|wait\\s+for\\s+(?:my\\s+)?(?:approval|confirmation|ok|go-?ahead|review)|ask\\s+me\\s+(?:first|before)|before\\s+(?:pushing|sending|publishing|deploying|deleting|paying|installing)|check\\s+with\\s+me|confirm\\s+with\\s+me|drafts?|dry[\\s-]?run|preview\\s+first|review\\s+first|until\\s+i\\s+(?:say|approve|confirm)|once\\s+i\\s+(?:approve|confirm)|after\\s+i\\s+(?:review|approve|confirm)|commit\\s+only|i\\s+will\\s+(?:push|send|publish|deploy|delete|pay|install)|i'll\\s+(?:push|send|publish|deploy|delete|pay|install)|will\\s+(?:push|send|publish|deploy|delete|pay|install)(?:\\s+it)?\\s+myself|don'?t|do\\s+not|never|not\\s+yet|hold\\s+off|hold\\s+on|refrain|cancel|without\\s+(?:sending|pushing|publishing|deploying|deleting|paying|installing)|(?:for\\s+example|e\\.g\\.|example|sample|spec|docs?)\\s*:)\\b"
  ].join('|'),
  'i'
)

// "Tell me when done" is a hold only ahead of the order ("fix it, tell me when done, then push").
// After the order ("push it, tell me when done") the owner just wants to hear the result.
const REPORT_WHEN_DONE_RE = /(?:\u5b8c(?:\u4e86|\u540e|\u5f8c)?|\u597d(?:\u4e86|\u540e|\u5f8c)?)(?:\u518d|\u5148|\u5c31)?(?:\u544a\u8bc9|\u544a\u8a34|\u901a\u77e5|\u56de)\u6211|\b(?:tell|notify|ping|let)\s+me\b[^.;\n]*\b(?:done|finished|ready)\b/i

/** Whether the owner wants word from the employee before the clause at `orderIndex` is carried out. */
export function wantsWordBeforeOrder(clauses: readonly string[], orderIndex: number): boolean {
  return clauses.slice(0, orderIndex).some((clause) => REPORT_WHEN_DONE_RE.test(clause))
}

// Deferrals, future schedules, and recurring time expressions (Item 3).
const DEFERRAL_RE = new RegExp(
  [
    // \u660e\u5929/\u660e\u65e5/\u540e\u5929/\u5f8c\u5929/\u4eca\u665a/\u4eca\u5929\u665a\u4e0a/\u660e\u65e9/\u665a\u4e0a/\u4e0b\u5348/\u4e2d\u5348/\u508d\u665a/\u665a\u70b9/\u665a\u9ede/\u7a0d\u540e/\u7a0d\u5f8c/\u5f85\u4f1a/\u5f85\u6703/\u8fc7\u4f1a/\u904e\u6703/\u4e00\u4f1a\u513f/\u4e00\u6703\u5152/\u4e0b\u5468/\u4e0b\u9031/\u4e0b\u661f\u671f/\u4e0b\u4e2a\u6708/\u4e0b\u500b\u6708/\u4e0b\u6b21/\u4e0b\u73ed/\u56de\u5934/\u56de\u982d/\u6539\u5929/\u62e9\u65e5/\u64c7\u65e5/\u4ee5\u540e\u518d/\u4ee5\u5f8c\u518d/\u4e4b\u540e\u518d/\u4e4b\u5f8c\u518d/\u7b49\u4f1a/\u7b49\u6703/\u7b49\u4e00\u4e0b/\u5b9a\u65f6/\u5b9a\u6642/\u6bcf\u5929/\u6bcf\u65e5/\u6bcf\u5468/\u6bcf\u9031/\u6bcf\u6708/\u5b9a\u671f
    '(?:\\u660e\\u5929|\\u660e\\u65e5|\\u540e\\u5929|\\u5f8c\\u5929|\\u4eca\\u665a|\\u4eca\\u5929\\u665a\\u4e0a|\\u660e\\u65e9|\\u665a\\u4e0a|\\u4e0b\\u5348|\\u4e2d\\u5348|\\u508d\\u665a|\\u665a\\u70b9|\\u665a\\u9ede|\\u7a0d\\u540e|\\u7a0d\\u5f8c|\\u5f85\\u4f1a|\\u5f85\\u6703|\\u8fc7\\u4f1a|\\u904e\\u6703|\\u4e00\\u4f1a\\u513f|\\u4e00\\u6703\\u5152|\\u4e0b\\u5468|\\u4e0b\\u9031|\\u4e0b\\u661f\\u671f|\\u4e0b\\u4e2a\\u6708|\\u4e0b\\u500b\\u6708|\\u4e0b\\u6b21|\\u4e0b\\u73ed|\\u56de\\u5934|\\u56de\\u982d|\\u6539\\u5929|\\u62e9\\u65e5|\\u64c7\\u65e5|\\u4ee5\\u540e\\u518d|\\u4ee5\\u5f8c\\u518d|\\u4e4b\\u540e\\u518d|\\u4e4b\\u5f8c\\u518d|\\u7b49\\u4f1a|\\u7b49\\u6703|\\u7b49\\u4e00\\u4e0b|\\u5b9a\\u65f6|\\u5b9a\\u6642|\\u6bcf\\u5929|\\u6bcf\\u65e5|\\u6bcf\\u5468|\\u6bcf\\u9031|\\u6bcf\\u6708|\\u5b9a\\u671f|\\d+\\s*(?:\\u70b9|\\u9ede|\\u5c0f\\u65f6|\\u5c0f\\u6642|\\u5206\\u949f|\\u5206\\u9418|\\u5929)(?:\\u518d|\\u540e|\\u5f8c))',
    '\\b(?:tomorrow|tonight|this\\s+(?:evening|afternoon|night)|later|next\\s+(?:week|month|time|day)|after\\s+lunch|in\\s+(?:an?|\\d+)\\s*(?:min(?:ute)?s?|hours?|days?)|at\\s+\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|every\\s+(?:day|morning|evening|week|month)|daily|weekly|scheduled?)\\b'
  ].join('|'),
  'i'
)

// Conditionals and gated approval phrases (Item 3).
const CONDITIONAL_RE = new RegExp(
  [
    // \u5982\u679c/\u5047\u5982/\u8981\u662f/\u82e5\u662f/\u4e07\u4e00/\u842c\u4e00/\u4e00\u65e6/\u5018\u82e5/\u8981\u7684\u8bdd/\u8981\u7684\u8a71/\u9700\u8981\u65f6/\u9700\u8981\u6642/\u9700\u8981\u7684\u8bdd/\u9700\u8981\u7684\u8a71/\u6709\u9700\u8981\u518d/\u6709\u9700\u8981\u65f6/\u6709\u9700\u8981\u6642/\u89c6\u60c5\u51b5/\u8996\u60c5\u6cc1/\u770b\u60c5\u51b5/\u770b\u60c5\u6cc1/\u770b\u7ed3\u679c\u518d/\u770b\u7d50\u679c\u518d/\u518d\u51b3\u5b9a/\u518d\u6c7a\u5b9a/\u786e\u8ba4\u540e\u518d/\u78ba\u8a8d\u5f8c\u518d/\u540c\u610f\u540e\u518d/\u540c\u610f\u5f8c\u518d/\u95ee\u8fc7\u6211/\u554f\u904e\u6211/\u95ee\u6211\u518d/\u554f\u6211\u518d
    '(?:\\u5982\\u679c|\\u5047\\u5982|\\u8981\\u662f|\\u82e5\\u662f|\\u4e07\\u4e00|\\u842c\\u4e00|\\u4e00\\u65e6|\\u5018\\u82e5|\\u8981\\u7684\\u8bdd|\\u8981\\u7684\\u8a71|\\u9700\\u8981\\u65f6|\\u9700\\u8981\\u6642|\\u9700\\u8981\\u7684\\u8bdd|\\u9700\\u8981\\u7684\\u8a71|\\u6709\\u9700\\u8981\\u518d|\\u6709\\u9700\\u8981\\u65f6|\\u6709\\u9700\\u8981\\u6642|\\u89c6\\u60c5\\u51b5|\\u8996\\u60c5\\u6cc1|\\u770b\\u60c5\\u51b5|\\u770b\\u60c5\\u6cc1|\\u770b\\u7ed3\\u679c\\u518d|\\u770b\\u7d50\\u679c\\u518d|\\u518d\\u51b3\\u5b9a|\\u518d\\u6c7a\\u5b9a|\\u786e\\u8ba4\\u540e\\u518d|\\u78ba\\u8a8d\\u5f8c\\u518d|\\u540c\\u610f\\u540e\\u518d|\\u540c\\u610f\\u5f8c\\u518d|\\u95ee\\u8fc7\\u6211|\\u554f\\u904e\\u6211|\\u95ee\\u6211\\u518d|\\u554f\\u6211\\u518d)',
    '\\b(?:if|unless|in\\s+case|when\\s+needed|depending\\s+on)\\b'
  ].join('|'),
  'i'
)

// Safe Chinese negation particle before a verb (never trips on \u5206\u522b/\u7279\u522b/\u7c7b\u522b/\u7ea7\u522b/\u533a\u522b/\u522b\u4eba/\u522b\u7684/\u4e2a\u522b).
const ZH_NEG_PARTICLE =
  '(?:\\u4e0d|\\u6ca1|\\u6c92|\\u672a|\\u52ff|\\u65e0|\\u7121|(?<![\\u5206\\u7279\\u7c7b\\u985e\\u7ea7\\u7d1a\\u533a\\u5340\\u4e2a\\u500b\\u6d3e\\u5dee\\u9274\\u9451\\u8fa8\\u8bc6\\u8b58\\u79bb\\u96e2\\u544a\\u9053])(?:\\u522b|\\u5225)(?![\\u4eba\\u7684\\u5904\\u8655\\u6837\\u6a23\\u540d\\u79f0\\u7a31\\u81f4\\u626d\\u9488\\u91dd\\u5885]))'

const ZH_NEG_MOD = '[\\u8981\\u7528\\u5fc5\\u9700\\u80fd\\u53ef\\u51c6\\u8bb8\\u8a31\\u5148\\u518d\\u53bb\\u4e3b\\u52a8\\u81ea\\u884c]{0,2}'

const ACTION_NEG_STEMS: Partial<Record<PelagoBoundaryActionKind, string>> = {
  git_push: '(?:\\u63a8|\\u4f20|\\u50b3|\\bpush(?:ing)?\\b)',
  publish: '(?:\\u53d1\\u5e03|\\u767c\\u5e03|\\u53d1\\u7248|\\u767c\\u7248|\\u4e0a\\u67b6|\\u4e0a\\u4f20|\\u4e0a\\u50b3|\\b(?:publish|release|upload|ship)\\b)',
  deploy: '(?:\\u90e8\\u7f72|\\u4e0a\\u7ebf|\\u4e0a\\u7dda|\\u53d1\\u5e03|\\u767c\\u5e03|\\u63a8|\\b(?:deploy|release|roll\\s*out|push)\\b)',
  send_mail: '(?:\\u53d1|\\u767c|\\u5bc4|\\u8f6c\\u7ed9|\\u8f49\\u7d66|\\b(?:send(?:ing)?|email(?:ing)?|mail|deliver|forward)\\b)',
  send_im: '(?:\\u53d1|\\u767c|\\u901a\\u77e5|\\b(?:send(?:ing)?|post(?:ing)?|notify|message)\\b)',
  web_send: '(?:\\u53d1|\\u767c|\\u63d0\\u4ea4|\\u63a8|\\u4e0a\\u4f20|\\u4e0a\\u50b3|\\u4f20|\\u50b3|\\b(?:send|post|submit|push|publish|upload)\\b)',
  browser_act: '(?:\\u63d0\\u4ea4|\\u9012\\u4ea4|\\u905e\\u4ea4|\\bsubmit(?:ting)?\\b)',
  a2a_send: '(?:\\u53d1|\\u767c|\\u4ea4\\u7ed9|\\u4ea4\\u7d66|\\u59d4\\u6d3e|\\u8f6c\\u4ea4|\\u8f49\\u4ea4|\\b(?:send|delegate|hand\\s+(?:off|over))\\b)',
  service_call: '(?:\\u8c03\\u7528|\\u547c\\u53eb|\\u53d1|\\u767c|\\u63d0\\u4ea4|\\b(?:call|send|post|submit)\\b)',
  pay: '(?:\\u4ed8|\\u652f\\u4ed8|\\u6263\\u6b3e|\\u4e0b\\u5355|\\u4e0b\\u55ae|\\u8d2d\\u4e70|\\u8cfc\\u8cb7|\\u5145\\u503c|\\u7eed\\u8d39|\\u7e8c\\u8cbb|\\u8ba2\\u5355|\\u8a02\\u55ae|\\u8ba2\\u8d2d|\\u8a02\\u8cfc|\\u9884\\u8ba2|\\u9810\\u8a02|\\u6350\\u6b3e|\\b(?:pay|purchase|buy|charge|subscribe|checkout|order|book|donate)\\b)',
  lasting_delete: '(?:\\u5220|\\u522a|\\u6e05\\u7a7a|\\u6e05\\u9664|\\u79fb\\u9664|\\u9500\\u6bc1|\\u92b7\\u6bc0|\\u4e22\\u5f03|\\u4e1f\\u68c4|\\b(?:delete|remove|rm|wipe|purge|erase|drop|discard)\\b)',
  install_package: '(?:\\u5b89\\u88c5|\\u5b89\\u88dd|\\u88c5|\\u88dd|\\u5f15\\u5165|\\u5347\\u7ea7|\\u5347\\u7d1a|\\b(?:install|upgrade)\\b)',
  server_change:
    '(?:\\u590d\\u5236|\\u8907\\u88fd|\\u62f7|\\u4f20|\\u50b3|\\u653e|\\u79fb|\\u6539|\\u5efa|\\u91cd\\u542f|\\u91cd\\u555f|\\u5220|\\u522a|\\u6e05|\\b(?:copy|upload|put|send|move|rename|restart|create|delete|remove)\\b)',
  system_change: '(?:\\u91cd\\u542f|\\u91cd\\u555f|\\u505c\\u6b62|\\u6740|\\u6bba|\\u5173\\u95ed|\\u95dc\\u9589|\\b(?:restart|stop|kill)\\b)'
}

// Target exclusion / reservation markers (Item 3). Never trips on "\u5220\u9664/\u6e05\u9664/\u79fb\u9664".
const EXCLUSION_RES_RE = new RegExp(
  [
    // \u9664\u4e86/\u9664...\u5916/\u4ee5\u5916/\u9664\u5916/\u4e4b\u5916/\u7559\u7740/\u7559\u8457/\u4fdd\u7559/\u522b\u52a8/\u5225\u52d5/\u4e0d\u8981\u52a8/\u4e0d\u8981\u52d5/\u4e0d\u52a8/\u4e0d\u52d5/\u8df3\u8fc7/\u8df3\u904e/\u6392\u9664/\u5ffd\u7565/\u7565\u8fc7/\u7565\u904e
    '(?:\\u9664\\u4e86|(?<![\\u5220\\u522a\\u6e05\\u6d88\\u79fb\\u514d\\u6263\\u6392\\u5f00\\u958b\\u5e9f\\u5ee2\\u89e3\\u62b9\\u5378\\u6839])\\u9664[^\\n]{1,40}\\u5916|\\u4ee5\\u5916|\\u9664\\u5916|\\u4e4b\\u5916|\\u7559\\u7740|\\u7559\\u8457|\\u4fdd\\u7559|\\u522b\\u52a8|\\u5225\\u52d5|\\u4e0d\\u8981\\u52a8|\\u4e0d\\u8981\\u52d5|\\u4e0d\\u52a8|\\u4e0d\\u52d5|\\u8df3\\u8fc7|\\u8df3\\u904e|\\u6392\\u9664|\\u5ffd\\u7565|\\u7565\\u8fc7|\\u7565\\u904e)',
    '\\b(?:except(?:\\s+for)?|excluding|exclude|other\\s+than|but\\s+not|keep|preserve|leave\\s+alone|don\'?t\\s+touch|do\\s+not\\s+touch|skip|omit|spare)\\b'
  ].join('|'),
  'i'
)

const OTHER_ITEM_ONLY_RE =
  /(?:\u522b\u7684|\u5225\u7684|\u5176\u4ed6|\u5176\u5b83|\u6284\u9001|\b(?:other\s+files?|others?|the\s+rest|cc)\b)/i

// Strong punctuation + safe Chinese clause connectors (never splits "\u5e76\u6284\u9001").
const HARD_CLAUSE_SPLIT_RE =
  /[\u3002\uff01\uff1f\uff1b\uff1a!?;,\uff0c\n]+|(?:\u7136\u540e|\u7136\u5f8c|\u5e76\u4e14|\u4e26\u4e14|\u63a5\u7740|\u63a5\u8457|\u987a\u4fbf|\u9806\u4fbf|\u4f46\u662f|\u4e0d\u8fc7|\u4e0d\u904e|\u540c\u65f6|\u540c\u6642)|(?:\u5e76|\u4e26)(?!\u6284\u9001)|\b(?:then|but)\b/gi

// Split English "and" ONLY before a clause starter / verb, preserving target lists ("a.md and b.md", "lodash and axios").
const EN_AND_CLAUSE_SPLIT_RE =
  /\s+\band\b(?=\s+(?:please|just|directly|immediately|then|finally|go\s+ahead|push|git\s+push|publish|release|upload|ship|deploy|roll\s*out|go\s+live|send|email|mail|deliver|forward|post|notify|message|submit|sync|delegate|hand|call|pay|purchase|buy|charge|subscribe|checkout|delete|remove|rm|wipe|purge|erase|install|upgrade|restart|stop|kill|create|open|comment|edit|update|keep|preserve|leave|skip|don'?t|do\s+not)\b)/gi

const EN_AND_BEFORE_CLAUSE_VERB_RE =
  /^(?:please|just|directly|immediately|then|finally|push|publish|release|upload|deploy|send|email|mail|post|notify|submit|pay|delete|remove|rm|install|create|open|comment|keep|leave|skip|don'?t|do\s+not)\b/i

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function textMentionsToken(text: string, token: string): boolean {
  const trimmed = token.trim()
  if (!trimmed || trimmed.length < 2) {
    return false
  }
  const escaped = escapeRegex(trimmed)
  if (/^[A-Za-z0-9@._/:+-]+$/.test(trimmed)) {
    const startBound = /^[A-Za-z0-9_]/.test(trimmed)
      ? '(?:^|[^A-Za-z0-9_@.-])'
      : '(?:^|\\s|["\'`(\\[]|\\u300c|\\u300e)'
    const endBound = /[A-Za-z0-9_]$/.test(trimmed)
      ? '(?=$|[^A-Za-z0-9_@.-]|\\.(?:\\s|$))'
      : '(?=$|\\s|["\'`),.!?;:\\]]|\\u3002|\\uff0c|\\u300d|\\u300f)'
    return new RegExp(`${startBound}${escaped}${endBound}`, 'i').test(text)
  }
  return text.toLowerCase().includes(trimmed.toLowerCase())
}

/** Removes fenced code blocks and markdown blockquotes so pasted content never triggers approval. */
export function stripQuotedAndCodeBlocks(text: string): string {
  const withoutFences = text.replace(/```[\s\S]*?```/g, ' ')
  return withoutFences
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join('\n')
    .trim()
}

/** Masks inline quoted mentions with a non-matching token unless the quoted span is literally a known target. */
export function maskInlineQuotes(text: string, allowedTargets: readonly string[] = []): string {
  const allowed = new Set(allowedTargets.map((t) => t.trim().toLowerCase()).filter(Boolean))
  return text.replace(INLINE_QUOTES_RE, (...groups: string[]) => {
    const inner = (groups.slice(1, 7).find((g) => typeof g === 'string') ?? '').trim()
    if (inner && allowed.has(inner.toLowerCase())) {
      return ` ${inner} `
    }
    return ` ${QUOTED_PLACEHOLDER} `
  })
}

/** Splits a message into clauses while preserving target lists (`X and Y`, `a.md, b.md`, `X \u5e76\u6284\u9001 Y`). */
export function splitIntoClauses(text: string): string[] {
  // Keep comma-separated target items together when the right side is a single bare identifier (e.g. "a.md, b.md").
  const protectedCommas = text.replace(
    /([A-Za-z0-9@._/:+-]+)\s*,\s*([A-Za-z0-9@._/:+-]+)(?=$|\s*(?:,|and\b|\u548c|\u4e0e|\u8207|[\u3002\uff01\uff1f\uff1b!?;.\n]))/gi,
    (match, left: string, right: string) =>
      EN_AND_BEFORE_CLAUSE_VERB_RE.test(right) ? match : `${left} \uE003C\uE003 ${right}`
  )
  return protectedCommas
    .replace(EN_AND_CLAUSE_SPLIT_RE, '\n')
    .split(HARD_CLAUSE_SPLIT_RE)
    .map((part) => part.replaceAll('\uE003C\uE003', ',').trim())
    .filter(Boolean)
}

/** True when a message has a question, hold, deferral, conditional, or negated action verb. */
export function hasNegationOrHoldOrQuestion(
  text: string,
  actionKind?: PelagoBoundaryActionKind
): boolean {
  const masked = maskInlineQuotes(text)
  if (
    QUESTION_RE.test(masked) ||
    GLOBAL_HOLD_RE.test(masked) ||
    DEFERRAL_RE.test(masked) ||
    CONDITIONAL_RE.test(masked)
  ) {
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
  return negActionRe.test(masked)
}

/** True when any clause excludes or reserves one of the requested targets (Item 3). */
export function hasTargetExclusionOrReservation(
  clauses: readonly string[],
  targetTokens: readonly string[]
): boolean {
  for (const clause of clauses) {
    if (!EXCLUSION_RES_RE.test(clause)) {
      continue
    }
    if (targetTokens.some((tok) => textMentionsToken(clause, tok))) {
      return true
    }
    if (!OTHER_ITEM_ONLY_RE.test(clause)) {
      return true
    }
  }
  return false
}
