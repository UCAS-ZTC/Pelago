// In-app trilingual release note entry for Pelago v0.1.19.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0119_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.19',
  tag: 'v0.1.19',
  titleEn: 'Full Reality-Audit Remediation, Security Hardening & Zero-CLI Parity',
  titleZh: '真伪审计全量整改、安全加固与默认零 CLI 能力补齐',
  titleZhHant: '真偽審計全量整改、安全加固與預設零 CLI 能力補齊',
  descriptionEn:
    'Closes all 34 findings from the v0.1.18 multi-agent reality audit and every P0/P1 issue raised by three independent cross-reviews: isolates bot CLI auth from the owner runtime token, repairs SOP blueprints and Model-Swap Eval, wires Pelago Direct into failover, text AI and avatar generation, hardens evidence grounding, fixes Engineering Mode interactions, plugs external-agent background leaks, and completes Simplified/Traditional Chinese catalogs.',
  descriptionZh:
    '完成 v0.1.18 多 Agent 真伪审计全部 34 项整改，并清零 3 轮独立交叉审核提出的全部 P0/P1 问题：员工 CLI 鉴权与 Owner 运行时令牌彻底隔离，修通 SOP 内置蓝图与沙箱换模评估，Pelago Direct 接入跨商容灾、文本 AI 与头像生成，加固原文溯源防篡改，修复工程模式交互，封堵外置代理后台漏风，并补齐简繁中文全量词条。',
  descriptionZhHant:
    '完成 v0.1.18 多 Agent 真偽審計全部 34 項整改，並清零 3 輪獨立交叉審核提出的全部 P0／P1 問題：員工 CLI 鑑權與 Owner 執行階段權杖徹底隔離，修通 SOP 內建藍圖與沙箱換模評估，Pelago Direct 接入跨商容災、文字 AI 與頭像生成，加固原文溯源防竄改，修復工程模式互動，封堵外置代理背景漏風，並補齊簡繁中文全量詞條。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.19`,
  highlights: [
    {
      titleEn: 'Governance & Sandbox Security Hardening',
      titleZh: '治理鉴权与沙箱安全加固',
      titleZhHant: '治理鑑權與沙箱安全加固',
      summaryEn:
        'Bot shells now receive session-bound CLI tokens in isolated profiles (fail-closed, constant-time checks), so clearing env vars can no longer impersonate the owner; bots.delete and cross-bot memory edits are owner/self only; bot.create runs through governance with model policy checks; auto-allowed bot report commands are strict ASCII; Azure DevOps tokens are origin-bound and forge credentials fail closed without OS encryption.',
      summaryZh:
        '员工 Shell 改用隔离目录中的会话级 CLI 令牌（fail-closed、常量时间校验），清空环境变量再也无法冒充 Owner；bots.delete 与跨员工记忆修改仅限 Owner/本人；bot.create 走完整治理与模型策略校验；自动放行的汇报命令限定纯 ASCII；Azure DevOps 令牌绑定源站，凭据在无系统加密时拒绝落盘。',
      summaryZhHant:
        '員工 Shell 改用隔離目錄中的工作階段級 CLI 權杖（fail-closed、常數時間校驗），清空環境變數再也無法冒充 Owner；bots.delete 與跨員工記憶修改僅限 Owner／本人；bot.create 走完整治理與模型策略校驗；自動放行的匯報命令限定純 ASCII；Azure DevOps 權杖綁定來源站，憑證在無系統加密時拒絕落盤。'
    },
    {
      titleEn: 'SOP Pipelines, Model-Swap Eval & Evidence Grounding That Actually Work',
      titleZh: 'SOP 产线、沙箱换模评估与原文溯源真闭环',
      titleZhHant: 'SOP 產線、沙箱換模評估與原文溯源真閉環',
      summaryEn:
        'Parallel branches keep their outputs with isolated state, evidence links survive summary steps, Feedback & Retry truly re-runs loops, retryable/timeoutMs are enforced, Webhook/Event rules can run pipelines without granting owner authority to tool sessions; Eval adds semantic scoring, zero production side effects and atomic subpipeline apply; grounding blocks scale/currency/negation/accounting-sign tampering without footnote or year false positives.',
      summaryZh:
        '并行分支隔离状态并保留输出，汇总步正确挂载证据，Feedback & Retry 真正重跑循环，retryable/timeoutMs 生效；Webhook/事件规则可触发产线且不向工具会话授予 Owner 权限；评估新增语义评分、零生产副作用与原子子产线应用；溯源拦截量级/币种/否定/会计负数篡改，且不误伤年份与脚注。',
      summaryZhHant:
        '並行分支隔離狀態並保留輸出，彙總步正確掛載證據，Feedback & Retry 真正重跑迴圈，retryable／timeoutMs 生效；Webhook／事件規則可觸發產線且不向工具工作階段授予 Owner 權限；評估新增語意評分、零生產副作用與原子子產線套用；溯源攔截量級／幣別／否定／會計負數竄改，且不誤傷年份與註腳。'
    },
    {
      titleEn: 'Pelago Direct Zero-CLI Parity, FinOps Accuracy & Proxy Support',
      titleZh: 'Pelago Direct 零 CLI 能力补齐、FinOps 精准计费与代理支持',
      titleZhHant: 'Pelago Direct 零 CLI 能力補齊、FinOps 精準計費與代理支援',
      summaryEn:
        'Restores cross-provider 429 failover and economy background routing for Pelago Direct, honors HTTPS_PROXY/HTTP_PROXY/ALL_PROXY, routes commit/PR/branch naming, dictation cleanup and avatar generation through Model Fabric, injects shared topic knowledge at session start, enforces daily quota units, provider pricing overrides and in-flight USD reserves, and shows real per-model spend.',
      summaryZh:
        '恢复 Pelago Direct 跨商 429 容灾与后台经济路由，支持 HTTPS_PROXY/HTTP_PROXY/ALL_PROXY；Commit/PR/分支命名、听写润色与头像生成接入 Model Fabric；会话启动注入共享专题知识；每日配额单位、供应商定价覆盖与在途 USD 预扣真实生效，统计页按真实模型展示花费。',
      summaryZhHant:
        '恢復 Pelago Direct 跨商 429 容災與背景經濟路由，支援 HTTPS_PROXY／HTTP_PROXY／ALL_PROXY；Commit／PR／分支命名、聽寫潤飾與頭像生成接入 Model Fabric；工作階段啟動注入共享專題知識；每日配額單位、供應商定價覆寫與在途 USD 預扣真實生效，統計頁依真實模型展示花費。'
    },
    {
      titleEn: 'Engineering Mode, Isolation Gates, CLI & Full Chinese Localization',
      titleZh: '工程模式、外置隔离门、CLI 与简繁中文全量本地化',
      titleZhHant: '工程模式、外置隔離門、CLI 與簡繁中文全量在地化',
      summaryEn:
        'Fixes HTML preview, review-note sending, all search entry points and bottom-dock reveal in Engineering Mode; Fix with AI and Start Work launch Pelago Direct; six background external-agent services and AI Vault scanning respect opt-in policy while Session History indexes Pelago Direct; pelago --help lists flagship commands honestly; pelago://pair works end to end; zh and zh-Hant cover all 28,009 keys.',
      summaryZh:
        '修复工程模式 HTML 预览、批注发送、全部搜索入口与底栏展开；Fix with AI 与 Start Work 可直接拉起 Pelago Direct；6 项外置代理后台服务与 AI Vault 扫描严格遵守按需开启策略，会话历史可检索 Pelago Direct 对话；pelago --help 如实列出旗舰命令；pelago://pair 端到端可用；简繁中文覆盖全部 28,009 条词条。',
      summaryZhHant:
        '修復工程模式 HTML 預覽、註解傳送、全部搜尋入口與底欄展開；Fix with AI 與 Start Work 可直接啟動 Pelago Direct；6 項外置代理背景服務與 AI Vault 掃描嚴格遵守按需開啟策略，工作階段歷史可檢索 Pelago Direct 對話；pelago --help 如實列出旗艦命令；pelago://pair 端到端可用；簡繁中文涵蓋全部 28,009 條詞條。'
    }
  ]
}
