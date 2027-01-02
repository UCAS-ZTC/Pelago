// Target tokenization, positive grammar pattern tables, and Item 2 unique-earlier-outward-destination lookup.
// All regex literals use ASCII \uXXXX escapes and Private-Use sentinels (\uE001) so bundles stay ASCII-clean with zero control chars.
import type { PelagoBoundaryActionKind } from '../../../shared/ztc-bots/pelago-approval-boundary'
import { escapeRegex, textMentionsToken } from './pelago-owner-said-so-clauses'
import type { OwnerSaidSoActionRequest } from './pelago-owner-said-so-rules'

export type TokenizedClause = {
  text: string
  matchedTargetIds: Set<number>
  matchedBranch: boolean
  hasExplicitDestination: boolean
}

export const TARGET_TOKEN_RE = /^\uE001T(\d+)\uE001/
export const BRANCH_TOKEN_RE = /^\uE001B\uE001(?:\s*(?:\u5206\u652f|\bbranch\b))?/i
export const DEFAULT_REMOTE_TOKEN_RE = /^\uE001R\uE001/
export const EXTRA_FILE_TOKEN_RE =
  /^(?:(?:[A-Za-z]:)?[A-Za-z0-9_./-]*\.[A-Za-z0-9]{1,10}|(?:[A-Za-z]:)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+)(?=$|\s|[,;\u3001\u548c\u4e0e\u8207\u8ddf\u53ca\u90fd\u5168\u4e00\u76f4\u5f7b\u5fb9\u6c38\u5220\u522a\u79fb])/
export const TARGET_SUFFIX_RE =
  /^(?:\s*(?:\u5206\u652f|\u4ed3\u5e93|\u5009\u5eab|\u7fa4\u91cc|\u7fa4\u88e1|\u7fa4|\u9891\u9053|\u983b\u9053|\b(?:branch|repo|repository|channel)\b))/i
export const LIST_SEP_RE =
  /^(?:\s*(?:\u5e76\u6284\u9001|\u4e26\u6284\u9001|\u6284\u9001(?:\u7ed9|\u7d66)?|\u4ee5\u53ca|\u548c|\u4e0e|\u8207|\u8ddf|\u53ca|\u3001|,|\band\s+cc\b|\band\b|\bcc\b)\s*)/i

export const DEL_LEAD_RE =
  /^(?:(?:\u6539\u5b8c|\u5199\u5b8c|\u5beb\u5b8c|\u505a\u5b8c|\u5f04\u5b8c|\u5904\u7406\u5b8c|\u8655\u7406\u5b8c|\u6574\u7406\u5b8c|\u6700\u540e|\u6700\u5f8c)(?:\u540e|\u5f8c)?|\u8bf7|\u8acb|\u9ebb\u70e6|\u9ebb\u7169|\u5e2e\u6211|\u5e6b\u6211|\u76f4\u63a5|\u9a6c\u4e0a|\u99ac\u4e0a|\u7acb\u523b|\u5c31|\u987a\u624b|\u9806\u624b|\u5206\u522b|\u5206\u5225|\u4e00\u8d77|\u5148|\b(?:please|just|directly|immediately|finally|when\s+done)\b)\s*/i
export const ZH_DEL_MOD_RE =
  /^(?:\u4e5f|\u90fd|\u5168\u90e8|\u5168|\u7edf\u7edf|\u7d71\u7d71|\u4e00\u8d77|\u4e00\u5e76|\u4e00\u4f75|\u76f4\u63a5|\u5f7b\u5e95|\u5fb9\u5e95|\u6c38\u4e45|\u5b8c\u5168)\s*/
export const ZH_DEL_VERB_RE =
  /^(?:\u5f7b\u5e95\u5220\u9664|\u5fb9\u5e95\u522a\u9664|\u5f7b\u5e95\u5220\u6389|\u5fb9\u5e95\u522a\u6389|\u6c38\u4e45\u5220\u9664|\u6c38\u4e45\u522a\u9664|\u6c38\u4e45\u5220\u6389|\u6c38\u4e45\u522a\u6389|\u5220\u9664|\u522a\u9664|\u5220\u6389|\u522a\u6389|\u79fb\u9664|\u5220\u4e86\u5427|\u522a\u4e86\u5427)/
export const EN_DEL_VERB_RE = /^(?:permanently\s+)?\b(?:delete|remove|rm|wipe|purge|erase)\b\s*/i

export const PREFIX_COMPLETION_NO_OBJ_RE =
  /^(?:\u6309[\u4e00-\u9fff]{1,4})?(?:\u90fd|\u5168\u90e8|\u5168)?(?:\u6539|\u5199|\u5beb|\u4fee\u590d|\u4fee\u5fa9|\u4fee|\u5f04|\u505a|\u6574\u7406|\u5904\u7406|\u8655\u7406|\u6253\u5305|\u6784\u5efa|\u69cb\u5efa|\u6d4b\u8bd5|\u6e2c\u8a66|\u68c0\u67e5|\u6aa2\u67e5|\u8dd1|\u6838\u5bf9|\u6838\u5c0d|\u63d0\u4ea4|\u51c6\u5907|\u6e96\u5099|\u641e)(?:\u5b8c|\u597d|\u5b9a|\u901a\u8fc7|\u901a\u904e)(?:\u4e86)?(?:\u4e4b\u540e|\u4e4b\u5f8c|\u4ee5\u540e|\u4ee5\u5f8c|\u540e|\u5f8c)?\s*/i
export const PREFIX_COMPLETION_WITH_OBJ_RE =
  /^(?:\u4fee\u590d|\u4fee\u5fa9|\u4fee|\u6539|\u5199|\u5beb|\u586b\u5199|\u586b\u5beb|\u586b|\u6574\u7406|\u5904\u7406|\u8655\u7406|\u8dd1|\u6253\u5305|\u6838\u5bf9|\u6838\u5c0d|\u6807\u6e05|\u6a19\u6e05)(?:\u5b8c|\u597d)?\s*(?:\u8fd9\u4e9b|\u9019\u4e9b|\u8fd9\u4e2a|\u9019\u500b|\u90a3\u4e2a|\u90a3\u500b|\u4e2a\u522b|\u500b\u5225)?\s*(?:bug|\u4ee3\u7801|\u4ee3\u78bc|\u6539\u52a8|\u6539\u52d5|\u9519\u5b57|\u932f\u5b57|\u95ee\u9898|\u554f\u984c|\u6d4b\u8bd5|\u6e2c\u8a66|\u6587\u4ef6|\u6587\u6863|\u6587\u6a94|\u62a5\u544a|\u5831\u544a|\u5185\u5bb9|\u5167\u5bb9|\u811a\u672c|\u8173\u672c|\u6570\u636e|\u6578\u64da|\u7ed3\u679c|\u7d50\u679c|\u90ae\u4ef6|\u90f5\u4ef6|\u8fd9\u5c01\u4fe1|\u9019\u5c01\u4fe1|\u4fe1|\u533a\u522b|\u5340\u5225|\u8868\u5355|\u8868\u55ae)\s*(?:\u4e4b\u540e|\u4e4b\u5f8c|\u4ee5\u540e|\u4ee5\u5f8c|\u540e|\u5f8c)\s*/i
export const PREFIX_SEQUENCE_RE =
  /^(?:\u6700\u540e|\u6700\u5f8c|\u5b8c\u4e86|\u597d\u4e86|\u6ca1\u95ee\u9898|\u6c92\u554f\u984c|\u90a3\u5c31|\u90a3|\b(?:finally|when\s+(?:you(?:'re|\s+are)\s+)?done|once\s+(?:it(?:'s|\s+is)\s+)?done|after\s+(?:that|finishing)|go\s+ahead(?:\s+and)?)\b)\s*/i
export const MANNER_RE =
  /^(?:\u8bf7\u4f60|\u8acb\u4f60|\u8bf7|\u8acb|\u9ebb\u70e6\u4f60|\u9ebb\u7169\u4f60|\u9ebb\u70e6|\u9ebb\u7169|\u5e2e\u6211|\u5e6b\u6211|\u5e2e\u5fd9|\u5e6b\u5fd9|\u4f60\u5e2e\u6211|\u4f60\u5e6b\u6211|\u4f60\u76f4\u63a5|\u4f60\u5c31|\u76f4\u63a5|\u9a6c\u4e0a|\u99ac\u4e0a|\u7acb\u523b|\u7acb\u5373|\u987a\u624b|\u9806\u624b|\u8d76\u7d27|\u8d95\u7dca|\u5feb|\u5148|\u5c31|\u4e5f|\u90fd|\u5168\u90e8|\u5168|\u4e00\u8d77|\u4e00\u5e76|\u4e00\u4f75|\u5206\u522b|\u5206\u5225|\u91cd\u65b0|\u518d|\b(?:please|just|directly|immediately|right\s+away|now|also)\b)\s*/i

export const GENERIC_OBJ_ZH_RE =
  /^(?:(?:\u8fd9\u4efd|\u9019\u4efd|\u8fd9\u5c01|\u9019\u5c01|\u8fd9\u5f20|\u9019\u5f35|\u8fd9\u6279|\u9019\u6279|\u8fd9\u4e2a|\u9019\u500b|\u8fd9\u4e9b|\u9019\u4e9b|\u8fd9|\u9019|\u90a3\u4efd|\u90a3\u5c01|\u90a3\u5f20|\u90a3\u5f35|\u90a3\u4e2a|\u90a3\u500b|\u90a3|\u672c\u6b21|\u8fd9\u6b21|\u9019\u6b21|\u5f53\u524d|\u7576\u524d|\u6700\u7ec8|\u6700\u7d42|\u6700\u65b0|\u65b0\u7684|\u5168\u90e8|\u6240\u6709|\u521a\u624d|\u525b\u624d|\u6539\u597d\u7684|\u5199\u597d\u7684|\u5beb\u597d\u7684|\u586b\u597d\u7684|\u6574\u7406\u597d\u7684|\u6253\u5305\u597d\u7684|\u4e00\u5c01|\u4e00\u4efd|\u5c01|\u4efd)\s*)?(?:\u6539\u52a8|\u6539\u52d5|\u4ee3\u7801|\u4ee3\u78bc|\u7a0b\u5f0f\u78bc|\u4fee\u6539|\u53d8\u66f4|\u8b8a\u66f4|\u63d0\u4ea4|\u62a5\u544a|\u5831\u544a|\u7ed3\u679c|\u7d50\u679c|\u90ae\u4ef6|\u90f5\u4ef6|\u4fe1|\u6b63\u6587|\u56de\u590d|\u56de\u8986|\u6458\u8981|\u603b\u7ed3|\u7e3d\u7d50|\u6c47\u62a5|\u532f\u5831|\u6587\u4ef6|\u6a94\u6848|\u6587\u6863|\u6587\u6a94|\u6570\u636e|\u6578\u64da|\u8d44\u6599|\u8cc7\u6599|\u9644\u4ef6|\u8868\u683c|\u8868\u5355|\u8868\u55ae|\u6e05\u5355|\u6e05\u55ae|\u5305|\u7248\u672c|\u4ea7\u7269|\u7522\u7269|\u9700\u6c42|\u6d88\u606f|\u8a0a\u606f|\u5185\u5bb9|\u5167\u5bb9|\u66f4\u65b0|\u5b83\u4eec|\u5b83\u5011|\u5b83|\u8fd9\u4e9b|\u9019\u4e9b|\u8fd9\u4e2a|\u9019\u500b)\s*/
export const GENERIC_OBJ_EN_RE =
  /^(?:(?:the|this|that|these|those|my|our|all|a|an)\s+)?(?:(?:final|latest|new|updated|current)\s+)?\b(?:changes?|code|commits?|edits?|fixes?|patch(?:es)?|report|summary|results?|letter|e-?mail|message|updates?|files?|docs?|documents?|data|forms?|package|pkg|build|release|it|them|this|that|these|everything)\b\s*/i
export const TAIL_RE =
  /^(?:\u5427|\u4e00\u4e0b|\u4e0b|\u51fa\u53bb|\u4e0a\u53bb|\u8fc7\u53bb|\u904e\u53bb|\u5c31\u884c\u4e86|\u5c31\u884c|\u5373\u53ef|\u5c31\u53ef\u4ee5\u4e86|\u53ef\u4ee5\u4e86|\u5c31\u597d\u4e86|\u5c31\u597d|\u597d\u4e86|\u597d|\u554a|\u5440|\u54e6|\u5462|\u5457|\u5504|\u8c22\u8c22|\u8b1d\u8b1d|\u611f\u8c22|\u611f\u8b1d|\b(?:out|up|now|right\s+now|right\s+away|immediately|directly|straight\s+away|please|permanently|when\s+(?:you(?:'re|\s+are)\s+)?done|once\s+(?:it(?:'s|\s+is)\s+)?done|after\s+(?:that|finishing))\b)\s*/i

export const GH_SUBACTION_VERB_RES: Record<'pr' | 'issue' | 'release', RegExp> = {
  pr: /^(?:(?:\u63d0\u4ea4|\u63d0|\u521b\u5efa|\u5275\u5efa|\u5efa\u7acb|\u53d1\u8d77|\u767c\u8d77|\u53d1|\u767c|\u5f00|\u958b|\u65b0\u5efa|\u8bc4\u8bba|\u8a55\u8ad6|\u56de\u590d|\u56de\u8986|\u66f4\u65b0|\u7f16\u8f91|\u7de8\u8f2f)(?:\u4e00\u4e2a|\u4e00\u500b|\u4e2a|\u500b|\u4e00\u4e0b)?\s*(?:pr|pull\s*request|mr|merge\s*request|\u5408\u5e76\u8bf7\u6c42|\u5408\u4f75\u8acb\u6c42)(?:\s*#?\d+)?|\b(?:create|open|submit|raise|file|comment(?:\s+on)?|review|edit|update)\s+(?:(?:a|the|this)\s+)?(?:pr|pull\s+request|mr|merge\s+request)(?:\s+#?\d+)?\b)\s*/i,
  issue: /^(?:(?:\u65b0\u5efa|\u5efa\u7acb|\u5efa|\u521b\u5efa|\u5275\u5efa|\u63d0\u4ea4|\u63d0|\u5f00|\u958b|\u53d1|\u767c|\u8bc4\u8bba|\u8a55\u8ad6|\u56de\u590d|\u56de\u8986|\u66f4\u65b0|\u7f16\u8f91|\u7de8\u8f2f)(?:\u4e00\u4e2a|\u4e00\u500b|\u4e2a|\u500b|\u4e00\u4e0b)?\s*(?:issue|\u8bae\u9898|\u8b70\u984c|\u5de5\u5355|\u5de5\u55ae)(?:\s*#?\d+)?|\b(?:create|open|file|submit|comment(?:\s+on)?|edit|update)\s+(?:(?:an?|the|this)\s+)?issue(?:\s+#?\d+)?\b)\s*/i,
  release: /^(?:(?:\u53d1\u5e03|\u767c\u5e03|\u521b\u5efa|\u5275\u5efa|\u5efa\u7acb|\u65b0\u5efa|\u53d1|\u767c|\u4e0a\u4f20|\u4e0a\u50b3|\u66f4\u65b0)(?:\u4e00\u4e2a|\u4e00\u500b|\u4e2a|\u500b|\u4e00\u4e0b)?\s*(?:release|\u53d1\u884c\u7248|\u767c\u884c\u7248|\u6b63\u5f0f\u7248|\u65b0\u7248\u672c)(?:\s+[A-Za-z0-9._-]+)?|\u53d1\u7248|\u767c\u7248|\b(?:create|publish|upload|cut|make|edit|update)\s+(?:(?:a|the|this)\s+)?release(?:\s+[A-Za-z0-9._-]+)?\b)\s*/i
}

export const ACTION_VERB_RES: Partial<Record<PelagoBoundaryActionKind, RegExp>> = {
  git_push: /^(?:\u63a8\u9001\u5230|\u63a8\u9001\u7ed9|\u63a8\u9001\u7d66|\u63a8\u9001\u81f3|\u63a8\u9001\u4e0a\u53bb|\u63a8\u9001|\u63a8\u4e0a\u53bb|\u63a8\u5230|\u63a8\u7ed9|\u63a8\u7d66|\u63a8\u81f3|\u4f20\u4e0a\u53bb|\u50b3\u4e0a\u53bb|\b(?:git\s+)?push\b)\s*/i,
  publish: /^(?:\u516c\u5f00\u53d1\u5e03|\u516c\u958b\u767c\u5e03|\u53d1\u5e03\u5230|\u767c\u5e03\u5230|\u53d1\u5e03|\u767c\u5e03|\u53d1\u7248|\u767c\u7248|\u4e0a\u67b6|\u4e0a\u4f20\u5230|\u4e0a\u50b3\u5230|\u4e0a\u4f20|\u4e0a\u50b3|\b(?:publish|release|upload|ship)\b)\s*/i,
  deploy: /^(?:\u90e8\u7f72\u4e0a\u7ebf\u5230|\u90e8\u7f72\u4e0a\u7dda\u5230|\u90e8\u7f72\u4e0a\u7ebf|\u90e8\u7f72\u4e0a\u7dda|\u90e8\u7f72\u5230|\u90e8\u7f72|\u4e0a\u7ebf\u5230|\u4e0a\u7dda\u5230|\u4e0a\u7ebf|\u4e0a\u7dda|\u53d1\u5e03\u5230|\u767c\u5e03\u5230|\u53d1\u5e03|\u767c\u5e03|\u63a8\u9001\u4e0a\u53bb|\u63a8\u9001\u5230|\u63a8\u9001|\u63a8\u4e0a\u53bb|\u4e0a\u4f20\u5230|\u4e0a\u50b3\u5230|\u4e0a\u4f20|\u4e0a\u50b3|\b(?:deploy|roll\s*out|go\s+live|publish|push|upload|apply|ship)\b)\s*/i,
  send_mail: /^(?:\u53d1\u9001\u7ed9|\u767c\u9001\u7d66|\u53d1\u9001\u5230|\u767c\u9001\u5230|\u4f20\u9001\u7ed9|\u50b3\u9001\u7d66|\u4f20\u9001\u5230|\u50b3\u9001\u5230|\u53d1\u90ae\u4ef6\u7ed9|\u767c\u90f5\u4ef6\u7d66|\u53d1\u90ae\u4ef6\u5230|\u767c\u90f5\u4ef6\u5230|\u53d1\u90ae\u4ef6|\u767c\u90f5\u4ef6|\u53d1\u4fe1\u7ed9|\u767c\u4fe1\u7d66|\u53d1\u4fe1|\u767c\u4fe1|\u53d1\u7ed9|\u767c\u7d66|\u4f20\u7ed9|\u50b3\u7d66|\u53d1\u5230|\u767c\u5230|\u4f20\u5230|\u50b3\u5230|\u53d1\u51fa\u53bb|\u767c\u51fa\u53bb|\u53d1\u8fc7\u53bb|\u767c\u904e\u53bb|\u53d1\u51fa|\u767c\u51fa|\u53d1\u9001|\u767c\u9001|\u5bc4\u7ed9|\u5bc4\u7d66|\u5bc4\u5230|\u5bc4\u51fa|\u8f6c\u53d1\u7ed9|\u8f49\u767c\u7d66|\u8f6c\u53d1\u5230|\u8f49\u767c\u5230|\u8f6c\u7ed9|\u8f49\u7d66|\b(?:send(?:\s+out)?|e-?mail|mail|deliver|forward)\b)\s*/i,
  send_im: /^(?:\u53d1\u9001\u7ed9|\u767c\u9001\u7d66|\u53d1\u9001\u5230|\u767c\u9001\u5230|\u4f20\u9001\u7ed9|\u50b3\u9001\u7d66|\u4f20\u9001\u5230|\u50b3\u9001\u5230|\u53d1\u7ed9|\u767c\u7d66|\u4f20\u7ed9|\u50b3\u7d66|\u53d1\u5230|\u767c\u5230|\u4f20\u5230|\u50b3\u5230|\u53d1\u51fa\u53bb|\u767c\u51fa\u53bb|\u53d1\u8fc7\u53bb|\u767c\u904e\u53bb|\u53d1\u51fa|\u767c\u51fa|\u53d1\u9001|\u767c\u9001|\u8f6c\u53d1\u7ed9|\u8f49\u767c\u7d66|\u8f6c\u53d1\u5230|\u8f49\u767c\u5230|\u901a\u77e5|\b(?:send(?:\s+out)?|post|notify|message|deliver)\b)\s*/i,
  web_send: /^(?:\u53d1\u9001\u7ed9|\u767c\u9001\u7d66|\u53d1\u9001\u5230|\u767c\u9001\u5230|\u53d1\u7ed9|\u767c\u7d66|\u53d1\u5230|\u767c\u5230|\u53d1\u51fa\u53bb|\u767c\u51fa\u53bb|\u53d1\u9001|\u767c\u9001|\u63d0\u4ea4\u5230|\u63d0\u4ea4\u7ed9|\u63d0\u4ea4\u7d66|\u63d0\u4ea4|\u540c\u6b65\u5230|\u540c\u6b65|\u4e0a\u4f20\u5230|\u4e0a\u50b3\u5230|\u4e0a\u4f20|\u4e0a\u50b3|\u63a8\u9001\u5230|\u63a8\u9001|\b(?:send|post|submit|upload|push|sync)\b)\s*/i,
  browser_act: /^(?:\u63d0\u4ea4\u5230|\u63d0\u4ea4|\u9012\u4ea4|\u905e\u4ea4|\bsubmit\b)\s*/i,
  a2a_send: /^(?:\u53d1\u9001\u7ed9|\u767c\u9001\u7d66|\u53d1\u7ed9|\u767c\u7d66|\u4ea4\u7ed9|\u4ea4\u7d66|\u59d4\u6d3e\u7ed9|\u59d4\u6d3e\u7d66|\u8f6c\u4ea4\u7ed9|\u8f49\u4ea4\u7d66|\u8f6c\u4ea4|\u8f49\u4ea4|\u8f6c\u7ed9|\u8f49\u7d66|\b(?:send|delegate|hand\s+(?:off|over)|assign)\b)\s*/i,
  service_call: /^(?:\u8c03\u7528|\u547c\u53eb|\u53d1\u9001|\u767c\u9001|\u63d0\u4ea4|\u540c\u6b65|\b(?:call|send|post|submit|sync)\b)\s*/i,
  pay: /^(?:\u4ed8\u6b3e\u7ed3\u8d26|\u4ed8\u6b3e\u7d50\u5e33|\u4ed8\u6b3e|\u652f\u4ed8|\u4ed8\u8d39|\u4ed8\u8cbb|\u6263\u6b3e|\u4e0b\u5355|\u4e0b\u55ae|\u8d2d\u4e70|\u8cfc\u8cb7|\u5145\u503c|\u7eed\u8d39|\u7e8c\u8cbb|\u7ed3\u8d26|\u7d50\u5e33|\u4e70\u5355|\u8cb7\u55ae|\b(?:pay(?:\s+for)?|purchase|buy|charge|subscribe(?:\s+to)?|checkout)\b)\s*/i,
  install_package: /^(?:\u5b89\u88c5|\u5b89\u88dd|\u88c5\u4e0a|\u88dd\u4e0a|\u88c5\u4e00\u4e0b|\u88dd\u4e00\u4e0b|\u5f15\u5165|\u5347\u7ea7|\u5347\u7d1a|\b(?:install|add(?:\s+packages?)?|upgrade)\b)\s*/i,
  system_change: /^(?:\u91cd\u542f|\u91cd\u555f|\u505c\u6b62|\u6740\u6389|\u6bba\u6389|\u5173\u95ed|\u95dc\u9589|\b(?:restart|stop|kill)\b)\s*/i
}

export const DEST_PREP_RE = /^(?:\u5230|\u7ed9|\u7d66|\u81f3|\u5f80|\u5411|\u4e0a(?!\u53bb)|\b(?:to|onto|on|into|in|at|for)\b(?:\s+the\b)?)\s*/i
export const PRE_DEST_PREP_RE = /^(?:\u7ed9|\u7d66|\u5411|\u5f80|\u5728|\u5bf9|\u5c0d)\s*/
export const BA_RE = /^(?:\u628a|\u5c07|\u5c06)\s*/

const OUTWARD_SEND_ACTIONS = new Set<PelagoBoundaryActionKind>(['send_mail', 'send_im', 'web_send', 'browser_act', 'a2a_send'])
const EMAIL_FIND_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const URL_HOST_FIND_RE = /\bhttps?:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})/gi
const CHANNEL_MENTIONS: readonly { id: string; re: RegExp }[] = [
  { id: 'feishu', re: /(?:\u98de\u4e66|\u98db\u66f8|\bfeishu\b|\blark\b)/i },
  { id: 'telegram', re: /(?:\u7535\u62a5|\u96fb\u5831|\btelegram\b)/i },
  { id: 'slack', re: /\bslack\b/i },
  { id: 'dingtalk', re: /(?:\u9489\u9489|\u91d8\u91d8|\bdingtalk\b)/i },
  { id: 'weixin', re: /(?:\u5fae\u4fe1|\u4f01\u5fae|\bwechat\b|\bweixin\b)/i }
]

/** True when owner refers to deleting contents *inside* a file rather than deleting the file itself. */
export function deletesContentsInsideFile(text: string, token: string): boolean {
  const escaped = escapeRegex(token.trim())
  if (!escaped) {
    return false
  }
  const zhInside = new RegExp(`${escaped}\\s*(?:\\u91cc\\u9762|\\u88e1\\u9762|\\u91cc|\\u88e1|\\u4e2d|\\u5185|\\u5167)`, 'i')
  const enInside = new RegExp(`\\b(?:in|inside|from|within)\\s+${escaped}(?=$|[^A-Za-z0-9_.-])`, 'i')
  return zhInside.test(text) || enInside.test(text)
}

function replaceWithBoundary(text: string, token: string, placeholder: string): { text: string; hit: boolean } {
  const trimmed = token.trim()
  if (!trimmed || trimmed.length < 2) {
    return { text, hit: false }
  }
  const escaped = escapeRegex(trimmed)
  const re = /^[A-Za-z0-9@._/:+-]+$/.test(trimmed)
    ? new RegExp(
        `${/^[A-Za-z0-9_]/.test(trimmed) ? '(^|[^A-Za-z0-9_@.-])' : '(^|\\s|["\'`(\\[]|\\u300c|\\u300e)'}${escaped}${/[A-Za-z0-9_]$/.test(trimmed) ? '(?=$|[^A-Za-z0-9_@.-]|\\.(?:\\s|$))' : '(?=$|\\s|["\'`),.!?;:\\]]|\\u3002|\\uff0c|\\u300d|\\u300f)'}`,
        'gi'
      )
    : new RegExp(`()${escaped}`, 'gi')
  let hit = false
  const replaced = text.replace(re, (_m, lead: string) => {
    hit = true
    return `${lead} ${placeholder} `
  })
  return { text: replaced, hit }
}

/** A file right in the company's folder for finished work, where every employee and the owner look: there is one place of
 *  that kind, so its name alone says which file is meant. */
const HANDED_OVER_RE = /\/_shared\/deliverables\/[^/]+$/i
const SHARED_FOLDER_ZH =
  '(?:\\u5171\\u4eab)?(?:\\u4ea4\\u4ed8|\\u6210\\u679c)?(?:\\u6587\\u4ef6\\u5939|\\u8cc7\\u6599\\u593e|\\u6587\\u4ef6\\u593e|\\u76ee\\u5f55|\\u76ee\\u9304)\\s*(?:\\u91cc\\u9762\\u7684|\\u88e1\\u9762\\u7684|\\u91cc\\u7684|\\u88e1\\u7684|\\u4e0b\\u7684|\\u4e2d\\u7684|\\u91cc|\\u88e1)?\\s*'

/** `\u5171\u4eab\u4ea4\u4ed8\u6587\u4ef6\u5939\u91cc\u7684 a.txt`, `a.txt in the shared folder`: the file alone is left. */
function withoutSharedFolder(clause: string, fileName: string): string {
  const file = escapeRegex(fileName)
  return clause
    .replace(new RegExp(`${SHARED_FOLDER_ZH}(?=${file}(?:$|[^A-Za-z0-9_.-]))`, 'gi'), ' ')
    .replace(new RegExp(`(${file})\\s+(?:in|from)\\s+the\\s+shared(?:\\s+deliverables)?\\s+folder\\b`, 'gi'), '$1')
}

export function tokenizeTargetsInClause(clause: string, request: OwnerSaidSoActionRequest): TokenizedClause {
  const isDel = request.isLastingDelete === true || request.actionKind === 'lasting_delete'
  const matchedTargetIds = new Set<number>()
  let work = clause
  let hasExplicitDestination = false

  const entries: { id: number; raw: string; isParentPair?: boolean; parent?: string; file?: string }[] = []
  if (request.requiredDestinations && request.requiredDestinations.length > 0) {
    request.requiredDestinations.forEach((target, id) => {
      if (isDel && target.insideWorkspace === false) {
        if (target.parentDirName && target.fileName) {
          entries.push({ id, raw: `${target.parentDirName}/${target.fileName}`, isParentPair: true, parent: target.parentDirName, file: target.fileName })
        }
        const isHandedOver = target.fileName !== undefined && HANDED_OVER_RE.test(target.primary.replaceAll('\\', '/'))
        if (isHandedOver) {
          work = withoutSharedFolder(work, target.fileName!)
        }
        for (const tok of [target.primary, ...(target.aliases ?? []), ...(isHandedOver ? [target.fileName!] : [])]) {
          if (tok.trim()) {
            entries.push({ id, raw: tok.trim() })
          }
        }
      } else {
        const toks = [target.primary, ...(target.aliases ?? []), ...(isDel && target.fileName ? [target.fileName] : [])]
        for (const tok of toks) {
          if (tok.trim()) {
            entries.push({ id, raw: tok.trim() })
          }
        }
      }
    })
  } else {
    for (const tok of [request.destination, ...(request.destinationAliases ?? [])]) {
      if (tok && tok.trim()) {
        entries.push({ id: 0, raw: tok.trim() })
      }
    }
  }

  for (const entry of entries) {
    if (!entry.isParentPair || !entry.parent || !entry.file) {
      continue
    }
    const pEsc = escapeRegex(entry.parent)
    const fEsc = escapeRegex(entry.file)
    const zhPair = new RegExp(`${pEsc}\\s*(?:\\u91cc\\u9762\\u7684|\\u88e1\\u9762\\u7684|\\u91cc\\u7684|\\u88e1\\u7684|\\u4e0b\\u7684|\\u4e2d\\u7684|\\u91cc|\\u88e1)\\s*${fEsc}(?=$|[^A-Za-z0-9_.-])`, 'gi')
    const enPair = new RegExp(`${fEsc}\\s+(?:in|under|inside)\\s+${pEsc}(?=$|[^A-Za-z0-9_.-])`, 'gi')
    const next1 = work.replace(zhPair, () => {
      matchedTargetIds.add(entry.id)
      hasExplicitDestination = true
      return ` \uE001T${entry.id}\uE001 `
    })
    work = next1.replace(enPair, () => {
      matchedTargetIds.add(entry.id)
      hasExplicitDestination = true
      return ` \uE001T${entry.id}\uE001 `
    })
  }

  const plainEntries = entries.filter((e) => !e.isParentPair).sort((a, b) => b.raw.length - a.raw.length)
  for (const entry of plainEntries) {
    const res = replaceWithBoundary(work, entry.raw, `\uE001T${entry.id}\uE001`)
    if (res.hit) {
      work = res.text
      matchedTargetIds.add(entry.id)
      hasExplicitDestination = true
    }
  }

  let matchedBranch = false
  if (request.actionKind === 'git_push' && request.gitPush?.branch) {
    const br = replaceWithBoundary(work, request.gitPush.branch, '\uE001B\uE001')
    if (br.hit) {
      work = br.text
      matchedBranch = true
    }
    if (request.gitPush.isMainBranch) {
      const zhMain = replaceWithBoundary(work, '\u4e3b\u5206\u652f', '\uE001B\uE001')
      if (zhMain.hit) {
        work = zhMain.text
        matchedBranch = true
      }
    }
  }
  if (request.actionKind === 'git_push' && request.isSingleDefaultDestination) {
    work = work.replace(/(?:\u8fdc\u7aef\u4ed3\u5e93|\u9060\u7aef\u5009\u5eab|\u8fdc\u7aef|\u9060\u7aef|\u8fdc\u7a0b|\u9060\u7a0b|\bremote\b)/gi, ' \uE001R\uE001 ')
  }
  return { text: work.replace(/\s+/g, ' ').trim(), matchedTargetIds, matchedBranch, hasExplicitDestination }
}

/** Item 2: Outward-send-only exception when an earlier clause named the single unique recipient in the whole message. */
export function hasUniqueEarlierOutwardDestination(
  clauses: readonly string[],
  verbClauseIdx: number,
  fullText: string,
  request: OwnerSaidSoActionRequest
): boolean {
  if (
    verbClauseIdx <= 0 ||
    request.boundary !== 'outward' ||
    !OUTWARD_SEND_ACTIONS.has(request.actionKind) ||
    request.isPayment ||
    request.isLastingDelete ||
    request.ghSubAction ||
    (request.requiredDestinations && request.requiredDestinations.length > 1)
  ) {
    return false
  }
  const candidates = (
    request.requiredDestinations?.[0]
      ? [request.requiredDestinations[0].primary, ...(request.requiredDestinations[0].aliases ?? [])]
      : [request.destination, ...(request.destinationAliases ?? [])]
  ).filter((v): v is string => Boolean(v && v.trim()))
  if (candidates.length === 0) {
    return false
  }
  const lowerAllowed = new Set(candidates.map((c) => c.trim().toLowerCase()))
  if (request.actionKind === 'send_mail') {
    const unique = new Set([...fullText.matchAll(EMAIL_FIND_RE)].map((m) => m[0].toLowerCase()))
    if (unique.size !== 1 || ![...unique].every((e) => lowerAllowed.has(e))) {
      return false
    }
  } else if (request.actionKind === 'send_im') {
    const unique = new Set(CHANNEL_MENTIONS.filter((c) => c.re.test(fullText)).map((c) => c.id))
    if (unique.size !== 1 || !request.destination || !unique.has(request.destination.toLowerCase())) {
      return false
    }
  } else if (request.actionKind === 'web_send' || request.actionKind === 'browser_act') {
    const unique = new Set([...fullText.matchAll(URL_HOST_FIND_RE)].map((m) => m[1]!.toLowerCase()))
    if (unique.size !== 1 || ![...unique].every((h) => lowerAllowed.has(h))) {
      return false
    }
  }
  for (let i = 0; i < verbClauseIdx; i += 1) {
    const prev = clauses[i]!
    for (const tok of candidates) {
      if (!textMentionsToken(prev, tok)) {
        continue
      }
      const esc = escapeRegex(tok.trim())
      const incoming = new RegExp(`(?:${esc}\\s*(?:\\u53d1\\u6765|\\u767c\\u4f86|\\u53d1\\u7ed9\\u6211|\\u767c\\u7d66\\u6211|\\u5bc4\\u6765|\\u5bc4\\u4f86|\\u7684\\u6765\\u4fe1|\\u7684\\u4f86\\u4fe1|\\bsent\\s+me\\b)|\\bfrom\\s+${esc})`, 'i')
      const recipient =
        request.actionKind === 'browser_act'
          ? new RegExp(
              `(?:(?:\\u6253\\u5f00|\\u6253\\u958b|\\u8bbf\\u95ee|\\u8a2a\\u554f|\\u8fdb\\u5165|\\u9032\\u5165|\\u53bb|\\u5728|\\u5230|\\b(?:open|visit|go\\s+to|on|at))\\s*(?:https?://)?${esc})`,
              'i'
            )
          : new RegExp(`(?:(?:\\u7ed9|\\u7d66|\\u5411|\\u5230|\\u53d1\\u7ed9|\\u767c\\u7d66|\\b(?:to|for))\\s*${esc})`, 'i')
      if (!incoming.test(prev) && recipient.test(prev)) {
        return true
      }
    }
  }
  return false
}
