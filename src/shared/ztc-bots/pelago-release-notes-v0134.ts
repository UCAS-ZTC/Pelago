import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0134_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.34',
  tag: 'v0.1.34',
  titleZh: '创始人生产力、多渠道触达与可视化交付全面升级（Wave 2）',
  titleZhHant: '創始人生產力、多管道觸達與視覺化交付全面升級（Wave 2）',
  titleEn:
    'Founder Productivity, Omnichannel Reach & Grounded Visual Delivery (Wave 2)',
  descriptionZh:
    '全面交付 Wave 2 九大能力升级与提示词前缀缓存优化：上线三层降噪今日动态收件箱、侧栏防抖与输入框闭环、全局悬浮「问总裁助理」与无抢焦画中画监看、12 类全实体 `@` 轻指针引用与零打扰会话书记员、商店合规 Chrome/Edge 无侵入扩展、零依赖可溯源 PPTX 编译与视觉像素级验收闭环、离线零权限官方排障助手、全渠道企业 IM 与云端语音播报、跨平台桌面 OCR 视觉兜底与外部 CLI 休眠/盲审隔离，以及安全沙箱批处理、工程省流压缩、派生语义记忆与热点一键建队。',
  descriptionZhHant:
    '全面交付 Wave 2 九大能力升級與提示詞前綴快取最佳化：上線三層降噪今日動態收件匣、側欄防抖與輸入框閉環、全域懸浮「問總裁助理」與無搶焦畫中畫監看、12 類全實體 `@` 輕指標引用與零打擾會話書記員、商店合規 Chrome/Edge 無侵入擴充功能、零相依可溯源 PPTX 編譯與視覺像素級驗收閉環、離線零權限官方排障助手、全管道企業 IM 與雲端語音播報、跨平台桌面 OCR 視覺兜底與外部 CLI 休眠／盲審隔離，以及安全沙盒批次處理、工程省流壓縮、派生語意記憶與熱點一鍵建隊。',
  descriptionEn:
    'Delivers all 9 Wave 2 upgrades plus static system-prompt prefix caching (98%+ cache hit): 3-tier noise-reduction Today triage inbox, sidebar anti-jitter & composer loop closure; global floating Ask Chief Quick Chat, Focus Mode capsule & non-stealing PiP monitor; 12-entity pelago:// pointer references, 30-min scratch pool & threadBrief clerk; store-compliant Chrome/Edge MV3 "Your Tabs Stay Yours" extension; zero-dep grounded PPTX compiler with 6-slide Vision-LLM QA; zero-privilege ephemeral Support Assistant with offline triage & bidirectional DLP; Feishu/Lark dual-brand, DingTalk Stream, Email draft-only, Telegram 10.1, opt-in WeChat iLink & Cloud TTS; cross-platform WinRT/Vision OCR, external CLI hibernation & per-session blind-review isolation; and sandboxed PTC, post-policy RTK output compression, derived semantic memory, Git hotspot team builder & sandboxed Generative UI.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.34`,
  highlights: [
    {
      titleZh: '创始人驾驶舱与知识中枢：三层降噪、问总裁助理、全实体 `@` 与可溯源 PPTX',
      titleZhHant: '創始人駕駛艙與知識中樞：三層降噪、問總裁助理、全實體 `@` 與可溯源 PPTX',
      titleEn: 'Founder cockpit: 3-tier Today triage, Ask Chief/PiP, pelago:// refs & grounded PPTX',
      summaryZh:
        '首页升级为待你拍板、待关注进展与例行心跳自动静默三层收件箱，补齐一键清零、侧栏防抖、草稿暂存、图片撤销恢复、安全文件拖出与持久化一键压缩；新增全局热键「问总裁助理」、专注模式毛玻璃胶囊与不抢焦画中画监看；统一 12 类实体的 `@` 轻指针卡片与 30 分钟引用保真暂存池，并推出零依赖企业级可溯源 PPTX 编译与视觉模型像素级验收闭环。',
      summaryZhHant:
        '首頁升級為待你拍板、待關注進展與例行心跳自動靜默三層收件匣，補齊一鍵清零、側欄防抖、草稿暫存、圖片復原、安全檔案拖出與持久化一鍵壓縮；新增全域快速鍵「問總裁助理」、專注模式毛玻璃膠囊與不搶焦畫中畫監看；統一 12 類實體的 `@` 輕指標卡片與 30 分鐘引用保真暫存池，並推出零相依企業級可溯源 PPTX 編譯與視覺模型像素級驗收閉環。',
      summaryEn:
        'Upgrades Home into a 3-tier attention/items/quiet inbox with Settle-All, Working sidebar anti-jitter, Prompt Stash, attachment Ctrl+Z undo, sandboxed OS drag-out, and persistent Compact Now; adds global Ask Chief Quick Chat, Focus Capsule, and non-stealing PiP monitor; unifies 12-kind pelago:// pointer references with 30-min scratch preservation and threadBrief; and delivers a zero-dep grounded PPTX compiler with 6-slide Vision-LLM QA.'
    },
    {
      titleZh: '多渠道高触达与零权限排障：合规浏览器扩展、全渠道 IM、云语音与离线诊断',
      titleZhHant: '多管道高觸達與零權限排障：合規瀏覽器擴充功能、全管道 IM、雲語音與離線診斷',
      titleEn: 'Store-compliant Chrome/Edge extension, enterprise IM/Cloud TTS & zero-priv Support',
      summaryZh:
        '推出「不抢你标签页」的 Chrome/Edge 扩展与零信任本地桥接，开箱可配对并强制在验证码、密码与支付环节交由人工接管；完善飞书/Lark 双品牌与话题会话隔离、钉钉流式通道、严格防外发的邮件仅草稿原料仓、Telegram 富文本与相册聚合、风险知情同意的微信实验通道（强制一次性验证码配对与全通道出站防泄密），并新增多厂商云端语音播报与 30 分钟纯内存离线排障助手。',
      summaryZhHant:
        '推出「不搶你分頁」的 Chrome/Edge 擴充功能與零信任本機橋接，開箱可配對並強制於驗證碼、密碼與支付環節交由人工接管；完善飛書／Lark 雙品牌與話題會話隔離、釘釘串流管道、嚴格防外發的郵件僅草稿原料倉、Telegram 富文字與相簿聚合、風險知情同意的微信實驗管道（強制一次性驗證碼配對與全管道出站防洩密），並新增多廠商雲端語音播報與 30 分鐘純記憶體離線排障助手。',
      summaryEn:
        'Ships a store-compliant Chrome/Edge MV3 extension with Tab Group isolation, 20s idle detach, and mandatory human takeover on CAPTCHA/password/payment/OTP; expands IM channels with Feishu/Lark dual-brand & topic isolation, DingTalk Stream, draft-only Email, Telegram 10.1 rich media, opt-in WeChat iLink with CSPRNG pairing & full outbound DLP, multi-provider Cloud TTS, and an offline zero-privilege Support Assistant with negation-aware DLP.'
    },
    {
      titleZh: '执行效率与安全底座再突破：98% 缓存命中、桌面 OCR、安全批处理与派生语义记忆',
      titleZhHant: '執行效率與安全底座再突破：98% 快取命中、桌面 OCR、安全批次處理與派生語意記憶',
      titleEn: '98% prompt-cache hit, WinRT/Vision OCR, safe PTC/RTK & derived semantic memory',
      summaryZh:
        '稳定直连引擎系统提示词静态前缀，实测多轮上游前缀缓存命中率跃升至 98%+；跨平台桌面自动化接入 Windows WinRT 与 macOS Vision 原生 OCR 视觉兜底，外部 CLI 补齐闲置休眠与会话级盲审隔离；新增严密封堵沙箱逃逸的安全批处理工具、严格后置脱敏的工程省流压缩（省流直通「模型路由中心」账本）、只读派生混合语义记忆、30 天代码热点一键建队与隔离沙箱互动图表。',
      summaryZhHant:
        '穩定直連引擎系統提示詞靜態前綴，實測多輪上游前綴快取命中率躍升至 98%+；跨平台桌面自動化接入 Windows WinRT 與 macOS Vision 原生 OCR 視覺兜底，外部 CLI 補齊閒置休眠與會話級盲審隔離；新增嚴密封堵沙盒逃逸的安全批次處理工具、嚴格後置脫敏的工程省流壓縮（省流直通「模型路由中心」帳本）、唯讀派生混合語意記憶、30 天程式碼熱點一鍵建隊與隔離沙盒互動圖表。',
      summaryEn:
        'Stabilizes static system prompt prefixes for 98%+ multi-turn cache hits; adds zero-dep WinRT and Apple Vision OCR visual fallbacks, external CLI idle hibernation & founder-gated blind-review isolation; and introduces a hardened Worker-isolated PTC batch runner, post-policy/post-DLP RTK output compression logged into Model Routing Center FinOps, read-only derived hybrid semantic memory, 30-day Git hotspot team builder, heterogeneous race blueprint, and sandboxed Generative UI widgets.'
    }
  ]
}
