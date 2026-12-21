// In-app trilingual release note entry for Pelago v0.1.21.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0121_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.21',
  tag: 'v0.1.21',
  titleEn: '3-Round Live Electron QA Remediation: 100+ Real-User Fixes Across OS, SOP, A2A, IDE & CLI',
  titleZh: '三轮全实机黑盒深测全量修复：覆盖公司 OS、SOP 成本熔断、A2A、工程 IDE 与 CLI',
  titleZhHant: '三輪全實機黑盒深測全量修復：覆蓋公司 OS、SOP 成本熔斷、A2A、工程 IDE 與 CLI',
  descriptionEn:
    'Fixes over 100 real-user issues uncovered across three rounds of live compiled Electron + real CLI black-box QA: eliminates the bundled main-runtime TDZ crash and priced loopback cost-cap bypass, restores 1-click blueprint org deployment and division channel auto-sync, repairs escalated delegation controls and War Room verified artifacts, adds GBK CSV editor decoding and Radix Dialog close click-through, fixes Engineering IDE post-turn-1 mode switching and 960px narrow layouts, and closes live CLI owner auth, ModelSpec parsing and exit codes.',
  descriptionZh:
    '闭环修复三轮全实机编译态 Electron 与实机 CLI 黑盒深测中发现的 100 余项真实用户缺陷：根除主进程循环依赖崩溃与本地定价网关绕过 SOP 成本上限熔断的 P0 故障，恢复一键组织蓝图装配与事业部子树同步频道，补齐已升级/失败委派处置按钮与作战室抽屉核验产物清单，修复 GBK 编码编辑器乱码与弹窗关闭遮罩吞点击，补齐工程模式首轮后 Agent/Plan/Ask 模式切换与 960px 窄屏适配，并全线打通本机主人 CLI 鉴权、ModelSpec 格式互通与非零退出码契约。',
  descriptionZhHant:
    '閉環修復三輪全實機編譯態 Electron 與實機 CLI 黑盒深測中發現的 100 餘項真實使用者缺陷：根除主程序循環相依崩潰與本機定價閘道繞過 SOP 成本上限熔斷的 P0 故障，恢復一鍵組織藍圖裝配與事業部子樹同步頻道，補齊已升級／失敗委派處置按鈕與作戰室抽屜核驗產物清單，修復 GBK 編碼編輯器亂碼與彈窗關閉遮罩吞點擊，補齊工程模式首輪後 Agent/Plan/Ask 模式切換與 960px 窄螢幕適配，並全線打通本機主人 CLI 驗證、ModelSpec 格式互通與非零結束碼契約。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.21`,
  highlights: [
    {
      titleEn: 'P0 Reliability: Zero TDZ Startup Crash, Priced Loopback Safety Caps & Clean GBK Editor',
      titleZh: '核心可靠性：清零主进程启动崩溃、SOP 本地定价熔断与 GBK 编辑器无乱码',
      titleZhHant: '核心可靠性：清零主程序啟動崩潰、SOP 本機定價熔斷與 GBK 編輯器無亂碼',
      summaryEn:
        'Eliminates the bundled pelagoOrgHooks circular TDZ crash; enforces explicit model pricing on loopback/local gateways (127.0.0.1 / local compatible gateway / OneAPI) across SOP direct_http steps, Grounded Extract usage accounting, maxTotalCostUsd safety caps and Model-Swap Eval FinOps savings; decodes GB18030/GBK/UTF-16 text cleanly in Monaco; preserves CJK export filenames, full runIds and safe 60s download blobs with toasts.',
      summaryZh:
        '根除打包后主进程 pelagoOrgHooks 循环初始化崩溃；为 127.0.0.1 / 本地兼容网关 / OneAPI 等配置显式定价的本地网关恢复 SOP 真实计费、maxTotalCostUsd 成本上限硬熔断、溯源提取实测 Token 落账与换模对比降本计算；Monaco 编辑器原生解码 GB18030/GBK/UTF-16 文件告别乱码；轨迹/蓝图导出保留中文文件名与完整 runId，延长安全下载有效期并补齐 Toast 反馈。',
      summaryZhHant:
        '根除打包後主程序 pelagoOrgHooks 循環初始化崩潰；為 127.0.0.1 / 本機相容閘道 / OneAPI 等配置顯式定價的本機閘道恢復 SOP 真實計費、maxTotalCostUsd 成本上限硬熔斷、溯源提取實測 Token 落帳與換模對比降本計算；Monaco 編輯器原生解碼 GB18030/GBK/UTF-16 檔案告別亂碼；軌跡／藍圖匯出保留中文檔名與完整 runId，延長安全下載有效期並補齊 Toast 回饋。'
    },
    {
      titleEn: 'Company OS: 1-Click Blueprints, Governance Escalation Closure & War Room Artifacts',
      titleZh: '公司 OS：一键蓝图装配、升级委派闭环、作战室产物抽屉与 A2A 裸域名发现',
      titleZhHant: '公司 OS：一鍵藍圖裝配、升級委派閉環、作戰室產物抽屜與 A2A 裸網域發現',
      summaryEn:
        'Fixes 1-click company blueprint deployment (accurate chief/member roles and subtree division channel sync), exposes Accept/Rework/Close actions on escalated and failed delegations without 21rem rail clipping, routes Briefing Inspect directly to Org Approvals with localized proposal summaries, populates the War Room Artifacts drawer tab with live Verified Artifacts, and auto-resolves bare-origin A2A peers to /.well-known/agent-card.json.',
      summaryZh:
        '修复欢迎引导一键部署组织蓝图（正确绑定幕僚长/小组角色并自动汇总子树创建事业部同步频道）；为已升级与失败委派补齐验收结单/打回返工/关闭按钮并彻底消除 21rem 侧栏裁切；简报待处理中文化提案摘要并一键直达组织审批栏；作战室抽屉「产物」页签真实展示核验产物并支持直开证据抽屉；外部 A2A 对端支持裸域名自动补全 /.well-known/agent-card.json。',
      summaryZhHant:
        '修復歡迎引導一鍵部署組織藍圖（正確綁定幕僚長／小組角色並自動彙總子樹建立事業部同步頻道）；為已升級與失敗委派補齊驗收結單／打回返工／關閉按鈕並徹底消除 21rem 側欄裁切；簡報待處理中文化提案摘要並一鍵直達組織審批欄；作戰室抽屜「產物」頁籤真實展示核驗產物並支援直開證據抽屜；外部 A2A 對端支援裸網域自動補全 /.well-known/agent-card.json。'
    },
    {
      titleEn: 'Engineering Mode IDE, Dialog Instant Click-Through & 960px Narrow Layout Polish',
      titleZh: '工程模式首轮后模式切换、全局弹窗零阻塞与 960px 窄屏打磨',
      titleZhHant: '工程模式首輪後模式切換、全域彈窗零阻塞與 960px 窄螢幕打磨',
      summaryEn:
        'Keeps the Agent / Plan / Ask switcher live after Turn 1 in the Engineering Mode AI panel; adds !important pointer-events-none on closing Radix Dialog/Sheet overlays to beat inline pointer-events:auto and end post-close click freezes; deduplicates mixed Windows backslash/slash editor tabs; hides the floating terminal button in Engineering Mode and fixes 960x700 Model Routing Center header wrapping and bottom terminal toolbar spacing.',
      summaryZh:
        '工程模式右侧 AI 编程助手首轮对话后持续保留并实时同步 Agent / Plan / Ask 模式切换器；在 Radix Dialog/Sheet 退出态启用强制 pointer-events-none 覆盖内联样式，彻底消除关闭弹窗后短暂吞点击；Windows 混用正反斜杠路径不再打开重复标签页；工程模式隐藏遮挡输入栏的悬浮终端按钮，并修复 960x700 下模型供应商区挤压与底部终端按钮重叠。',
      summaryZhHant:
        '工程模式右側 AI 編程助手首輪對話後持續保留並即時同步 Agent / Plan / Ask 模式切換器；於 Radix Dialog/Sheet 退出態啟用強制 pointer-events-none 覆寫內聯樣式，徹底消除關閉彈窗後短暫吞點擊；Windows 混用正反斜線路徑不再開啟重複分頁；工程模式隱藏遮擋輸入欄的懸浮終端按鈕，並修復 960x700 下模型供應商區擠壓與底部終端按鈕重疊。'
    },
    {
      titleEn: 'Live CLI Contracts, Owner Auth, Unified ModelSpec & Complete Chinese Polish',
      titleZh: '实机 CLI 契约闭环、主人鉴权、ModelSpec 互通与中文术语统一',
      titleZhHant: '實機 CLI 契約閉環、主人驗證、ModelSpec 互通與中文術語統一',
      summaryEn:
        'Registers pelago bot tools host-mcp, restores local human owner CLI access to bot model catalog/run/switch and bot create --role chief, harmonizes <agent>@<provider>::<model> / provider@model / provider/model specs across CLI and SOP pipelines, returns structured non-zero not_found and invalid_argument errors, eliminates legacy orca CLI copy leaks, and unifies Chinese SOP terminology across the app.',
      summaryZh:
        '补齐 pelago bot tools host-mcp 命令路由，打通本机人类主人执行 bot model catalog/run/switch 与 bot create --role chief 的权限闭环；统一 CLI 与 SOP 产线对 <agent>@<provider>::<model> 等多格式模型标识的解析；不存在目标与缺失文件参数准确返回非零退出码与结构化错误；清理 CLI 残余旧品牌文案并统一中文 SOP「产线」术语。',
      summaryZhHant:
        '補齊 pelago bot tools host-mcp 命令路由，打通本機人類主人執行 bot model catalog/run/switch 與 bot create --role chief 的權限閉環；統一 CLI 與 SOP 產線對 <agent>@<provider>::<model> 等多格式模型識別碼的解析；不存在目標與缺失檔案參數準確傳回非零結束碼與結構化錯誤；清理 CLI 殘餘舊品牌文案並統一中文 SOP「產線」術語。'
    }
  ]
}
