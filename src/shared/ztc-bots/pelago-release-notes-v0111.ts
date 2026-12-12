import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0111_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.11',
  tag: 'v0.1.11',
  titleEn:
    'Full Feature & Marketing Alignment: Direct Multimodal, 3-Layer Gateway Budgets, Composer Sinks, Onboarding BYOK, PDF Jump & IM Daily Briefing',
  titleZh:
    '功能与文档全面对齐版：Direct 多模态闭环、三层聚合预算与网关硬拦截、Composer Sinks、零 CLI 引导与 PDF 跳页/IM 晨报',
  titleZhHant:
    '功能與文件全面對齊版：Direct 多模態閉環、三層聚合預算與閘道硬攔截、Composer Sinks、零 CLI 引導與 PDF 跳頁/IM 晨報',
  descriptionEn:
    'Closes every last-mile wiring gap and marketing scope mismatch found in our v0.1.10 reality audit: unlocks inline image upload & visible turn notices in Pelago Direct, preserves context handoff across same-CLI Model Fabric swaps, adds fail-closed 3-layer (Company -> Department Subtree -> Bot) budget hard caps enforced at Model Fabric Loopback Gateway (HTTP 403) and in-process IR, upgrades SOP Composer with executionMode & Output Sinks editors plus a 7th A2A-safe blueprint, restores + New Squad & Channel Metadata in Company Desk sidebar, adds zero-CLI BYOK/Ollama setup inside Onboarding Step 2, wires PDF exact page jump in Evidence Drawer, and ships a zero-idle 09:00 local IM morning operating briefing scheduler (0 new npm deps).',
  descriptionZh:
    '全面收口 v0.1.10 功能现状审计发现的所有「最后一公里」接线缺口与文档对齐项：打通 Pelago Direct 聊天框原生图片发送与可见回合通知、修复同引擎 Model Fabric 切换上下文交接、上线公司/部门子树/员工三层聚合硬预算上限并在 Model Fabric 环回网关（HTTP 403）与进程内 IR 同步失败闭合强制拦截、为 SOP Composer 补齐执行模式与 Sinks 可视化编辑器及第 7 套开箱即用 A2A 只读蓝图、恢复侧边栏新建跨部门项目组与频道元信息入口、在引导向导第 2 步直连 BYOK/Ollama 配置、打通 PDF 证据抽屉精确页码跳转，并上线零闲置每日 09:00 IM 晨报推送（0 新增 npm 依赖）。',
  descriptionZhHant:
    '全面收口 v0.1.10 功能現狀審計發現的所有「最後一哩路」接線缺口與文件對齊項：打通 Pelago Direct 聊天框原生圖片傳送與可見回合通知、修復同引擎 Model Fabric 切換上下文交接、上線公司/部門子樹/員工三層聚合硬預算上限並於 Model Fabric 環回閘道（HTTP 403）與行程內 IR 同步失敗閉合強制攔截、為 SOP Composer 補齊執行模式與 Sinks 視覺化編輯器及第 7 套開箱即用 A2A 唯讀藍圖、恢復側邊欄新建跨部門專案組與頻道元資訊入口、於引導精靈第 2 步直連 BYOK/Ollama 設定、打通 PDF 證據抽屜精確頁碼跳轉，並上線零閒置每日 09:00 IM 晨報推播（0 新增 npm 相依）。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.11`,
  highlights: [
    {
      titleEn: 'Pelago Direct Multimodal Polish, Same-CLI Handoff & True-Offline Boot',
      titleZh: 'Pelago Direct 多模态交互闭环、同引擎切换交接与默认零外连',
      titleZhHant: 'Pelago Direct 多模態互動閉環、同引擎切換交接與預設零外連',
      summaryEn:
        'Enables imagePrompts on Pelago Direct so NativeChatComposer accepts pasted/dropped images, prevents turn-fold from hiding MCP/attachment/compaction notices (with compaction de-duplication), preserves conversation excerpt handoff and warm handle pools across same-CLI Model Fabric swaps (claude@A -> claude@B), gates WSL host policy live updates behind Cloud Compatibility, and reports live app version in A2A Agent Cards.',
      summaryZh:
        '开启 Pelago Direct 的 imagePrompts 能力使输入框支持粘贴与拖拽图片，防止回合折叠隐藏 MCP 故障/附件跳过/压缩提示（并消除压缩分隔线重复刷屏），同 CLI 切换 Model Fabric 供应商时自动附带上下文交接摘要且不清空暖句柄池，默认关闭 WSL 主机策略后台联网拉取，A2A Agent Card 动态读取当前应用版本号。',
      summaryZhHant:
        '開啟 Pelago Direct 的 imagePrompts 能力使輸入框支援貼上與拖曳圖片，防止回合折疊隱藏 MCP 故障/附件略過/壓縮提示（並消除壓縮分隔線重複洗版），同 CLI 切換 Model Fabric 供應商時自動附帶上下文交接摘要且不清空暖控制代碼池，預設關閉 WSL 主機策略背景聯網拉取，A2A Agent Card 動態讀取目前應用版本號。'
    },
    {
      titleEn: '3-Layer Aggregate Budget Hard Caps & Loopback Gateway Enforcement',
      titleZh: '公司/部门子树/员工三层聚合预算硬上限与网关强制拦截',
      titleZhHant: '公司/部門子樹/員工三層聚合預算硬上限與閘道強制攔截',
      summaryEn:
        'Monotonically tightens parent->child budgets so child policies cannot loosen parent caps, aggregates spend across bot, ancestor/self department subtrees (including department heads and legacy rows), and company-wide totals (including standalone Direct calls), fails closed on unreadable policy/department/ledger state, enforces caps across Model Fabric Loopback Gateway (HTTP 403, skipping rate-limit CLI failover), in-process IR, SOP steps, and artifact extraction, and adds a Company Aggregate Budget Guardrails card in Model Registry.',
      summaryZh:
        '实现单调收紧的三层预算继承（子级无法放宽父级上限），支持员工个体、上级/本级部门子树（含部门主管与历史归属）与全公司聚合花费统计，策略或账本不可读时严格失败闭合；在 Model Fabric 环回网关（返回 HTTP 403 并跳过限流回切外部 CLI）、进程内 IR、SOP 产线与可信抽取全链路硬拦截，并在模型注册中心新增「公司级聚合预算上限」可视化表单。',
      summaryZhHant:
        '實作單調收緊的三層預算繼承（子級無法放寬父級上限），支援員工個體、上級/本級部門子樹（含部門主管與歷史歸屬）與全公司聚合花費統計，策略或帳本不可讀時嚴格失敗閉合；於 Model Fabric 環回閘道（回傳 HTTP 403 並略過限流回切外部 CLI）、行程內 IR、SOP 產線與可信抽取全鏈路硬攔截，並於模型註冊中心新增「公司級聚合預算上限」視覺化表單。'
    },
    {
      titleEn: 'SOP Composer Modes/Sinks, 7th A2A Blueprint, Squads & Accurate Step Costing',
      titleZh: 'SOP 执行模式/Sinks 编排、第 7 套 A2A 蓝图、跨部门项目组与精准计费',
      titleZhHant: 'SOP 執行模式/Sinks 編排、第 7 套 A2A 藍圖、跨部門專案組與精準計費',
      summaryEn:
        'Wires Blueprint "Create & Run Now" and Composer "Save & Run" directly into the Run Input dialog when {{input.*}} variables are present; adds visual executionMode and Output Sinks (Card / Shared/Dept/Bot Memory / IM) editors to SOP Composer; ships a 7th A2A-safe readonly blueprint; uses measured usage & provider/local pricing for direct_http step costUsd; and restores + New Squad and Channel Metadata actions in the Company Desk sidebar.',
      summaryZh:
        '一键蓝图「创建并立即运行」与 Composer「保存并运行」检测 {{input.*}} 后自动弹出运行入参表单；Composer 补齐 executionMode 与输出 Sinks（卡片/共享·部门·员工记忆/IM 推送）可视化编辑器并新增第 7 套开箱即可暴露 A2A 的只读蓝图；direct_http 步骤改用实测 Token 与供应商/本地免费定价计算 costUsd；侧边栏完整恢复「新建跨部门项目组」与频道元信息管理入口。',
      summaryZhHant:
        '一鍵藍圖「建立並立即執行」與 Composer「儲存並執行」偵測 {{input.*}} 後自動彈出執行入參表單；Composer 補齊 executionMode 與輸出 Sinks（卡片/共享·部門·員工記憶/IM 推播）視覺化編輯器並新增第 7 套開箱即可暴露 A2A 的唯讀藍圖；direct_http 步驟改用實測 Token 與供應商/本機免費定價計算 costUsd；側邊欄完整恢復「新建跨部門專案組」與頻道元資訊管理入口。'
    },
    {
      titleEn: 'Onboarding BYOK/Ollama Setup, PDF Exact Page Jump & IM 09:00 Morning Briefing',
      titleZh: '首次引导零 CLI 直连、PDF 精确跳页与每日 09:00 IM 晨报',
      titleZhHant: '首次引導零 CLI 直連、PDF 精確跳頁與每日 09:00 IM 晨報',
      summaryEn:
        'Adds Built-in Pelago Direct + "Connect API Key / Ollama" directly inside Onboarding Step 2 and defaults zero-CLI users to Pelago Direct; adds exact PDF page jumping from Evidence Drawer into PdfViewer (with workspace fallback & Windows UNC path hardening); and introduces a zero-idle 09:00 local daily operating briefing scheduler with persistent once-per-day dedup and wake catch-up for paired Feishu/Telegram owners.',
      summaryZh:
        '引导向导第 2 步直接展示内置 Pelago Direct 与「配置 API Key / Ollama」快捷入口，未装外部 CLI 的用户默认启用 Pelago Direct；证据抽屉点击 PDF 来源可精确跳转至 PdfViewer 对应页码（支持无工作区兜底与 Windows UNC 路径防护）；新增零闲置每日 09:00 本地经营晨报调度器（支持重启持久化去重与休眠唤醒 3 小时内补发），为已配对飞书/Telegram 推送 0-Token 简报。',
      summaryZhHant:
        '引導精靈第 2 步直接顯示內建 Pelago Direct 與「設定 API Key / Ollama」快速入口，未裝外部 CLI 的使用者預設啟用 Pelago Direct；證據抽屜點擊 PDF 來源可精確跳轉至 PdfViewer 對應頁碼（支援無工作區兜底與 Windows UNC 路徑防護）；新增零閒置每日 09:00 本機經營晨報排程器（支援重啟持久化去重與休眠喚醒 3 小時內補發），為已配對飛書/Telegram 推播 0-Token 簡報。'
    }
  ]
}
