import {
  PELAGO_ARCHIVED_RELEASE_NOTES,
  PELAGO_RELEASES_URL,
  type PelagoReleaseHighlight,
  type PelagoReleaseNoteEntry
} from './pelago-release-notes-archive'
import { PELAGO_V009_RELEASE_NOTE } from './pelago-release-notes-v009'
import { PELAGO_V010_RELEASE_NOTE } from './pelago-release-notes-v010'
import { PELAGO_V011_RELEASE_NOTE } from './pelago-release-notes-v011'
import { PELAGO_V012_RELEASE_NOTE } from './pelago-release-notes-v012'
import { PELAGO_V013_RELEASE_NOTE } from './pelago-release-notes-v013'
import { PELAGO_V017_RELEASE_NOTE } from './pelago-release-notes-v017'
import { PELAGO_V018_RELEASE_NOTE } from './pelago-release-notes-v018'
import { PELAGO_V019_RELEASE_NOTE } from './pelago-release-notes-v019'
import { PELAGO_V0110_RELEASE_NOTE } from './pelago-release-notes-v0110'
import { PELAGO_V0111_RELEASE_NOTE } from './pelago-release-notes-v0111'
import { PELAGO_V0112_RELEASE_NOTE } from './pelago-release-notes-v0112'
import { PELAGO_V0113_RELEASE_NOTE } from './pelago-release-notes-v0113'
import { PELAGO_V0114_RELEASE_NOTE } from './pelago-release-notes-v0114'
import { PELAGO_V0115_RELEASE_NOTE } from './pelago-release-notes-v0115'
import { PELAGO_V0116_RELEASE_NOTE } from './pelago-release-notes-v0116'
import { PELAGO_V0117_RELEASE_NOTE } from './pelago-release-notes-v0117'
import { PELAGO_V0118_RELEASE_NOTE } from './pelago-release-notes-v0118'
import { PELAGO_V0119_RELEASE_NOTE } from './pelago-release-notes-v0119'
import { PELAGO_V0120_RELEASE_NOTE } from './pelago-release-notes-v0120'
import { PELAGO_V0121_RELEASE_NOTE } from './pelago-release-notes-v0121'
import { PELAGO_V0122_RELEASE_NOTE } from './pelago-release-notes-v0122'
import { PELAGO_V0123_RELEASE_NOTE } from './pelago-release-notes-v0123'
import { PELAGO_V0124_RELEASE_NOTE } from './pelago-release-notes-v0124'
import { PELAGO_V0125_RELEASE_NOTE } from './pelago-release-notes-v0125'
import { PELAGO_V0126_RELEASE_NOTE } from './pelago-release-notes-v0126'
import { PELAGO_V0127_RELEASE_NOTE } from './pelago-release-notes-v0127'
import { PELAGO_V0128_RELEASE_NOTE } from './pelago-release-notes-v0128'
import { PELAGO_V0129_RELEASE_NOTE } from './pelago-release-notes-v0129'
import { PELAGO_V0130_RELEASE_NOTE } from './pelago-release-notes-v0130'
import { PELAGO_V0131_RELEASE_NOTE } from './pelago-release-notes-v0131'
import { PELAGO_V0132_RELEASE_NOTE } from './pelago-release-notes-v0132'
import { PELAGO_V0133_RELEASE_NOTE } from './pelago-release-notes-v0133'
import { PELAGO_V0134_RELEASE_NOTE } from './pelago-release-notes-v0134'
import { PELAGO_V0135_RELEASE_NOTE } from './pelago-release-notes-v0135'
import { PELAGO_V0136_RELEASE_NOTE } from './pelago-release-notes-v0136'
import { PELAGO_V0137_RELEASE_NOTE } from './pelago-release-notes-v0137'
import { PELAGO_V0138_RELEASE_NOTE } from './pelago-release-notes-v0138'
import { PELAGO_V0139_RELEASE_NOTE } from './pelago-release-notes-v0139'
import { PELAGO_V0200_RELEASE_NOTE } from './pelago-release-notes-v0200'
import { PELAGO_V0201_RELEASE_NOTE } from './pelago-release-notes-v0201'
import { PELAGO_V0222_RELEASE_NOTE } from './pelago-release-notes-v0222'
import { PELAGO_V0223_RELEASE_NOTE } from './pelago-release-notes-v0223'
import { PELAGO_V0224_RELEASE_NOTE } from './pelago-release-notes-v0224'

export { PELAGO_RELEASES_URL, type PelagoReleaseHighlight, type PelagoReleaseNoteEntry }

export const PELAGO_ISSUES_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'
export const PELAGO_NEW_ISSUE_URL = 'https://github.com/UCAS-ZTC/Pelago/issues/new'

export const PELAGO_RELEASE_NOTES: readonly PelagoReleaseNoteEntry[] = [
  PELAGO_V0224_RELEASE_NOTE,
  PELAGO_V0223_RELEASE_NOTE,
  PELAGO_V0222_RELEASE_NOTE,
  PELAGO_V0201_RELEASE_NOTE,
  PELAGO_V0200_RELEASE_NOTE,
  PELAGO_V0139_RELEASE_NOTE,
  PELAGO_V0138_RELEASE_NOTE,
  PELAGO_V0137_RELEASE_NOTE,
  PELAGO_V0136_RELEASE_NOTE,
  PELAGO_V0135_RELEASE_NOTE,
  PELAGO_V0134_RELEASE_NOTE,
  PELAGO_V0133_RELEASE_NOTE,
  PELAGO_V0132_RELEASE_NOTE,
  PELAGO_V0131_RELEASE_NOTE,
  PELAGO_V0130_RELEASE_NOTE,
  PELAGO_V0129_RELEASE_NOTE,
  PELAGO_V0128_RELEASE_NOTE,
  PELAGO_V0127_RELEASE_NOTE,
  PELAGO_V0126_RELEASE_NOTE,
  PELAGO_V0125_RELEASE_NOTE,
  PELAGO_V0124_RELEASE_NOTE,
  PELAGO_V0123_RELEASE_NOTE,
  PELAGO_V0122_RELEASE_NOTE,
  PELAGO_V0121_RELEASE_NOTE,
  PELAGO_V0120_RELEASE_NOTE,
  PELAGO_V0119_RELEASE_NOTE,
  PELAGO_V0118_RELEASE_NOTE,
  PELAGO_V0117_RELEASE_NOTE,
  PELAGO_V0116_RELEASE_NOTE,
  PELAGO_V0115_RELEASE_NOTE,
  PELAGO_V0114_RELEASE_NOTE,
  PELAGO_V0113_RELEASE_NOTE,
  PELAGO_V0112_RELEASE_NOTE,
  PELAGO_V0111_RELEASE_NOTE,
  PELAGO_V0110_RELEASE_NOTE,
  PELAGO_V019_RELEASE_NOTE,
  PELAGO_V018_RELEASE_NOTE,
  PELAGO_V017_RELEASE_NOTE,
  {
    version: '0.1.6',
    tag: 'v0.1.6',
    titleEn:
      'Verified Agent Pipeline (Phase 1): Character-Offset Source Grounding & Evidence Drawer',
    titleZh: '可信产物与字符级原文溯源引擎（Verified Agent Pipeline · Phase 1）',
    titleZhHant: '可信產物與字元級原文溯源引擎（Verified Agent Pipeline · Phase 1）',
    descriptionEn:
      'Introduces Pelago Verified Artifacts and a pure-TypeScript CJK-aware Source Grounding Engine with zero new dependencies and zero Python runtime. Every claim extracted from project files or documents is deterministically aligned to exact UTF-16 character offsets and line numbers with a built-in Numeric Integrity Gate that blocks hallucinated numbers, sign flips, and unit swaps — wired end-to-end into Pelago Direct, Live Cards, Shared Brain memory provenance, delegation reports, CLI, and an interactive Evidence Drawer with one-click jump to Engineering Mode Monaco.',
    descriptionZh:
      '上线 Pelago 可信产物体系（VerifiedArtifact）与纯 TypeScript 中英文原生溯源引擎，零新增外部依赖、零 Python 运行时。每一条从文档或代码抽取的结论均可确定性对齐至精确 UTF-16 字符偏移与行号，内置数值完整性守门实时拦截数字幻觉、正负号翻转与单位篡改；全链路贯通 Pelago Direct 内置工具、简报实时卡片、共享大脑记忆溯源、委派汇报、CLI 与交互式原文高亮抽屉，支持一键跨模式跳转工程 IDE 精准定位行号。',
    descriptionZhHant:
      '上線 Pelago 可信產物體系（VerifiedArtifact）與純 TypeScript 中英文原生溯源引擎，零新增外部相依、零 Python 執行環境。每一條從文件或程式碼抽取的結論均可確定性對齊至精確 UTF-16 字元偏移與行號，內建數值完整性守門即時攔截數字幻覺、正負號翻轉與單位竄改；全鏈路貫通 Pelago Direct 內建工具、簡報即時卡片、共享大腦記憶溯源、委派彙報、CLI 與互動式原文高亮抽屜，支援一鍵跨模式跳轉工程 IDE 精準定位行號。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.6`,
    highlights: [
      {
        titleEn: 'Pure-TS CJK Source Grounding Engine & Numeric Integrity Gate',
        titleZh: '纯 TS 中英文原生溯源引擎与数值完整性守门',
        titleZhHant: '純 TS 中英文原生溯源引擎與數值完整性守門',
        summaryEn:
          'Features a boundary-aware dynamic document chunker, NFKC + CJK tokenizer preserving exact CRLF/UTF-16 offsets, and a 4-tier WordAligner (exact -> boundary -> inverted-index windowed LCS fuzzy -> ungrounded). Rejects numeric hallucinations (18.5% -> 81.5%), sign inversions (-18.5 -> 18.5), Chinese numeral tampering, and currency/unit swaps. Supports both Model Routing Center LLM extraction and a 0-Token deterministic verification path usable by all 24 harnesses.',
        summaryZh:
          '内置边界感知动态分块器、保留原始 CRLF/UTF-16 偏移的 CJK+NFKC 分词器与 4 级瀑布式对齐引擎（精确 → 边界 → 倒排窗口 LCS 模糊 → 未落地），严格拦截数字换位、正负号翻转、子串截断、中文数字篡改与单位替换；同时支持模型路由中心抽取与全 24 种引擎通用的 0-Token 确定性核验通路。',
        summaryZhHant:
          '內建邊界感知動態分塊器、保留原始 CRLF/UTF-16 偏移的 CJK+NFKC 分詞器與 4 級瀑布式對齊引擎（精確 → 邊界 → 倒排視窗 LCS 模糊 → 未落地），嚴格攔截數字換位、正負號翻轉、子字串截斷、中文數字竄改與單位替換；同時支援模型路由中心抽取與全 24 種引擎通用的 0-Token 確定性核驗通路。'
      },
      {
        titleEn: 'Off-Main-Thread VerifiedArtifact Store, Pelago Direct Tool & CLI',
        titleZh: '离主线程可信产物库、Pelago Direct 第 9 工具与完整 CLI',
        titleZhHant: '離主執行緒可信產物庫、Pelago Direct 第 9 工具與完整 CLI',
        summaryEn:
          'Stores verified artifacts and memory provenance in an off-main-thread SQLite worker (bot-artifacts.sqlite) with 90-day retention, secret scrubbing, and confined fd-safe file reading. Adds extract_grounded as Pelago Direct’s 9th built-in sandboxed tool with inline chat cards, plus bot artifact extract|verify|list|show|remove|rm CLI commands and delegation report --artifacts aggregation.',
        summaryZh:
          '在离主线程 SQLite Worker（bot-artifacts.sqlite）中持久化可信产物与共享记忆溯源索引，具备 90 天保留清理、全字段密钥脱敏与安全文件沙箱读取；新增 Pelago Direct 第 9 个内置工具 extract_grounded 及对话内结构化卡片，提供完整 bot artifact CLI 与 bot report --artifacts 委派核验聚合。',
        summaryZhHant:
          '於離主執行緒 SQLite Worker（bot-artifacts.sqlite）中持久化可信產物與共享記憶溯源索引，具備 90 天保留清理、全欄位金鑰脫敏與安全檔案沙箱讀取；新增 Pelago Direct 第 9 個內建工具 extract_grounded 及對話內結構化卡片，提供完整 bot artifact CLI 與 bot report --artifacts 委派核驗聚合。'
      },
      {
        titleEn: 'Interactive Evidence Highlight Drawer & One-Click IDE Line Jump',
        titleZh: '交互式原文高亮抽屉、卡片/共享大脑联动与一键跳入工程 IDE',
        titleZhHant: '互動式原文高亮抽屜、卡片/共享大腦聯動與一鍵跳入工程 IDE',
        summaryEn:
          'Live Cards and Shared Brain MEMORY.md entries now display clickable provenance badges and filter pills that open a slide-over Evidence Drawer with excerpt/full-source toggle, multi-span highlight stepping, freshness/truncation banners, and ungrounded alerts. Clicking "Locate in editor" switches seamlessly into Engineering Mode 4-Pane IDE and jumps Monaco straight to the verified line across Git worktrees, folder workspaces, and remote hosts.',
        summaryZh:
          '简报实时卡片与共享大脑 MEMORY.md 全面支持可点击溯源徽章与「已溯源/未溯源」筛选胶囊；侧滑抽屉提供片段/全文双视图、多处高亮步进、源文件新鲜度提示与未落地告警，点击「在编辑器中定位」可从公司模式一键切入工程模式 4 栏 IDE 并在 Monaco 源码中精准定位验证行号。',
        summaryZhHant:
          '簡報即時卡片與共享大腦 MEMORY.md 全面支援可點擊溯源徽章與「已溯源/未溯源」篩選膠囊；側滑抽屜提供片段/全文雙檢視、多處高亮步進、來源檔案新鮮度提示與未落地告警，點擊「於編輯器中定位」可由公司模式一鍵切入工程模式 4 欄 IDE 並於 Monaco 原始碼中精準定位驗證行號。'
      }
    ]
  },
  {
    version: '0.1.5',
    tag: 'v0.1.5',
    titleEn: 'Dual-Mode Redesign: 4-Pane Coding IDE, Zero-Interruption Continuity & Org Chart Fix',
    titleZh: '双模式架构重塑：4 栏编码 IDE、跨模式零中断与组织架构修复',
    titleZhHant: '雙模式架構重塑：4 欄編碼 IDE、跨模式零中斷與組織架構修復',
    descriptionEn:
      'Redesigns Engineering Mode into a dedicated 4-pane Coding IDE (38px titlebar with zero outer 48px rail, left Explorer/Search/Git/Worktrees, center-top multi-tab Monaco editor, always-mounted bottom Terminal dock, and right AI Coding Agent with live Diff review) while keeping Company Mode focused on multi-bot organization workflows. Switching between modes keeps live PTY terminals, open editor tabs, and background company tasks 100% uninterrupted, and fixes Org Chart full-height alignment and unassigned-pool docking.',
    descriptionZh:
      '将工程模式彻底重塑为专属 4 栏编码 IDE（38px 紧凑顶栏无外侧 48px 竖条、左文件树/搜索/Git/Worktree、中上独立多标签 Monaco 代码编辑器、中下常驻集成终端、右 AI 编程 Agent 与实时 Diff 审查栏），与专注多 Bot 协作的公司模式形成清晰架构分界；跨模式切换时终端进程、源码标签与后台公司任务 100% 持续运行零中断，并全面修复组织架构满高齐平与底部未编组托盘。',
    descriptionZhHant:
      '將工程模式徹底重塑為專屬 4 欄編碼 IDE（38px 精簡頂欄無外側 48px 豎條、左檔案樹/搜尋/Git/Worktree、中上獨立多分頁 Monaco 程式碼編輯器、中下常駐整合終端、右 AI 編碼 Agent 與即時 Diff 審查欄），與專注多 Bot 協作的公司模式形成清晰架構分界；跨模式切換時終端行程、原始碼分頁與背景公司任務 100% 持續運行零中斷，並全面修復組織架構滿高齊平與底部未編組托盤。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.5`,
    highlights: [
      {
        titleEn: 'Dedicated 4-Pane Coding IDE Engineering Mode',
        titleZh: '全新 4 栏编码 IDE 工程模式（零外侧竖轨）',
        titleZhHant: '全新 4 欄編碼 IDE 工程模式（零外側豎軌）',
        summaryEn:
          'Ships a compact 38px titlebar with Repo/Worktree/Folder switcher, 3-pane layout toggles, and live Company Mode pulse pill; resizable left Explorer/Search/Git/Worktrees sidebar; isolated center-top Monaco multi-tab code editor with preview tabs, unsaved-change close guard, and smart entry-file auto-open; always-mounted bottom Terminal/Ports/Checks dock; and right AI Coding Agent panel with persistent changed-files Diff review and CJK-IME-safe composer.',
        summaryZh:
          '38px 极简顶栏集成仓库/分支切换器、三栏开关与实时公司脉搏胶囊；可拖拽左侧资源管理器（文件/搜索/Git/Worktree）；中上独立多标签 Monaco 代码编辑器（预览标签、未保存关闭拦截、自动打开入口源码、全 8 条 Diff/文件路由隔离）；中下可最大化常驻集成终端；右侧原生 AI 编程 Agent 面板（常驻变更文件审查条 + 输入法安全圆角输入器）。',
        summaryZhHant:
          '38px 極簡頂欄整合儲存庫/分支切換器、三欄開關與即時公司脈搏膠囊；可拖曳左側資源管理器（檔案/搜尋/Git/Worktree）；中上獨立多分頁 Monaco 程式碼編輯器（預覽分頁、未儲存關閉攔截、自動開啟入口原始碼、全 8 條 Diff/檔案路由隔離）；中下可最大化常駐整合終端；右側原生 AI 編碼 Agent 面板（常駐變更檔案審查條 + 輸入法安全圓角輸入器）。'
      },
      {
        titleEn: 'Zero-Interruption Round-Trip Continuity & Narrow Accessible Sheets',
        titleZh: '跨模式往返零中断与窄屏无障碍抽屉',
        titleZhHant: '跨模式往返零中斷與窄螢幕無障礙抽屜',
        summaryEn:
          'Keeps the bottom terminal workbench anchored at a constant React Fiber slot so toggling Company Mode <-> Engineering Mode preserves the exact same xterm DOM instance, running PTY processes, and all open editor tabs. Adds dynamic viewport width budgeting (>= 320px center guarantee), narrow < 900px modal overlay sheets with Escape and focus restoration, unified Cmd/Ctrl+B & pane commands, and ErrorBoundary isolation for all 4 IDE panes.',
        summaryZh:
          '底部终端工作台常驻同一 React Fiber 槽位，在公司模式与工程模式间反复切换时完整保留同一 xterm DOM 实例、存活 PTY 进程与全部已打开源码标签；新增动态宽度预算（保障中区 >= 320px）、< 900px 窄屏无障碍模态抽屉、统一 Cmd/Ctrl+B 与命令路由及 4 栏错误边界保护。',
        summaryZhHant:
          '底部終端工作台常駐同一 React Fiber 槽位，在公司模式與工程模式間反覆切換時完整保留同一 xterm DOM 實例、存活 PTY 行程與全部已開啟原始碼分頁；新增動態寬度預算（保障中區 >= 320px）、< 900px 窄螢幕無障礙模態抽屜、統一 Cmd/Ctrl+B 與指令路由及 4 欄錯誤邊界保護。'
      },
      {
        titleEn: 'Company Mode Org Chart Full-Height Alignment & Unassigned Tray',
        titleZh: '公司模式组织架构满高齐平与底部未编组托盘',
        titleZhHant: '公司模式組織架構滿高齊平與底部未編組托盤',
        summaryEn:
          'Fixes the Org Chart flex height chain so the pyramid canvas and Governance Rail align flush (0px height delta), docks the Unassigned Personnel Pool in a responsive CSS Grid bottom tray outside canvas zoom, raises panning reliability with window-level pointer tracking, and lowers the minimum zoom floor to 0.35.',
        summaryZh:
          '修复组织架构满高弹性布局链，使金字塔画布与右侧治理栏 0px 高度差完全齐平；将待分配人员池独立停靠于底部非缩放响应式网格托盘，升级窗口级平移拖拽并支持 0.35 下限缩放。',
        summaryZhHant:
          '修復組織架構滿高彈性佈局鏈，使金字塔畫布與右側治理欄 0px 高度差完全齊平；將待分配人員池獨立停靠於底部非縮放響應式網格托盤，升級視窗級平移拖曳並支援 0.35 下限縮放。'
      }
    ]
  },
  {
    version: '0.1.4',
    tag: 'v0.1.4',
    titleEn: 'Slim & Fast Edition: 183 MB Lighter, Zero-Idle Runtime & Unified Company Desk',
    titleZh: '极速瘦身版：减重 183 MB、零闲置运行时与统一公司工作台',
    titleZhHant: '極速瘦身版：減重 183 MB、零閒置執行期與統一公司工作台',
    descriptionEn:
      'Cuts 183 MB of uncompressed desktop payload and 95.5% of startup chunks (556 -> 25) with zero new dependencies while preserving every core Pelago capability. Moves offline speech and agent-browser CLI to opt-in packaging, trims Chromium and renderer locales to en / zh / zh-Hant, curates Shiki to 55 everyday dev languages, strips Monaco ts.worker, introduces a zero-idle runtime (0 PTY daemons at boot, 60s SQLite worker recycling, 0 outbound cloud requests by default), and unifies the UI on Company Desk with a clear Two-Tier Experience Switch.',
    descriptionZh:
      '零新增依赖完成全链路深度减重：削减 183 MB 未压缩桌面包体积、将主入口启动分块从 556 块压缩至 25 块（-95.5%），同时完整保留 Pelago 全部核心能力。将离线语音原生库与 agent-browser CLI 转为按需打包，裁剪 Chromium 与前端语种至英/简/繁三语，精选 55 门常用 Shiki 语法并剥离 6.6 MB Monaco ts.worker，打造零闲置运行时（开机 0 个常驻终端守护进程、60s SQLite 写线程自动回收、默认零云端外连），并将界面统一收口为 Company Desk 与公司/工程两档模式。',
    descriptionZhHant:
      '零新增相依完成全鏈路深度減重：削減 183 MB 未壓縮桌面包體積、將主入口啟動分塊由 556 塊精簡至 25 塊（-95.5%），同時完整保留 Pelago 全部核心能力。將離線語音原生庫與 agent-browser CLI 轉為按需打包，裁剪 Chromium 與前端語種至英/簡/繁三語，精選 55 門常用 Shiki 語法並剝離 6.6 MB Monaco ts.worker，打造零閒置執行期（開機 0 個常駐終端守護行程、60 秒 SQLite 寫入執行緒自動回收、預設零雲端外連），並將介面統一收口為 Company Desk 與公司/工程兩檔模式。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.4`,
    highlights: [
      {
        titleEn: '183 MB Uncompressed Diet & Maximum-Compression Installers',
        titleZh: '削减 183 MB 未压缩体积与极致压缩安装包',
        titleZhHant: '削減 183 MB 未壓縮體積與極致壓縮安裝包',
        summaryEn:
          'Excludes unbundled native speech runtime (-55.5 MB, opt-in via PELAGO_BUNDLE_SPEECH=1) and agent-browser CLI (-19.4 MB, opt-in via PELAGO_BUNDLE_AGENT_BROWSER=1) with clear inline Settings guidance. Trims Chromium locales from 55 to 3 (-47.1 MB), renderer JSONs to maintained trilingual overlays (-12.0 MB), foreign-OS ripgrep binaries (-23.5 MB), Shiki from 225 to 55 languages (-7.3 MB, -204 chunks), Monaco ts.worker (-6.6 MB), retired feature-wall animations (-9.2 MB), and test harness / locale bloat (-2.4 MB), paired with maximum release compression.',
        summaryZh:
          '默认移出本地原生语音组件（-55.5 MB，可通过 PELAGO_BUNDLE_SPEECH=1 按需打入）与 agent-browser CLI（-19.4 MB，可通过 PELAGO_BUNDLE_AGENT_BROWSER=1 按需打入）并在设置页给出优雅提示；裁剪 Chromium 语言包 55 → 3（-47.1 MB）、前端翻译包保留英/简/繁三语（-12.0 MB）、移除跨平台冗余 ripgrep（-23.5 MB）、Shiki 225 → 55 门常用语言（-7.3 MB / -204 分块）、移除无用 Monaco ts.worker（-6.6 MB）、旧功能墙动图（-9.2 MB）与测试钩子冗余（-2.4 MB），并开启发布包极限压缩。',
        summaryZhHant:
          '預設移出本機原生語音元件（-55.5 MB，可透過 PELAGO_BUNDLE_SPEECH=1 按需納入）與 agent-browser CLI（-19.4 MB，可透過 PELAGO_BUNDLE_AGENT_BROWSER=1 按需納入）並於設定頁提供清晰引導；裁剪 Chromium 語言包 55 → 3（-47.1 MB）、前端翻譯包保留英/簡/繁三語（-12.0 MB）、移除跨平台冗餘 ripgrep（-23.5 MB）、Shiki 225 → 55 門常用語言（-7.3 MB / -204 分塊）、移除無用 Monaco ts.worker（-6.6 MB）、舊功能牆動圖（-9.2 MB）與測試鉤子冗餘（-2.4 MB），並啟用發佈包極限壓縮。'
      },
      {
        titleEn: '95.5% Fewer Boot Chunks & Lazy Code-Split Surfaces',
        titleZh: '启动分块直降 95.5% 与重型页面按需分块',
        titleZhHant: '啟動分塊直降 95.5% 與重型頁面按需分塊',
        summaryEn:
          'Consolidates renderer boot graph from 556 chunks (10,674 KB) down to 25 chunks (8,833 KB) with strict 4-entry isolation and 0 static cycles. Splits Settings into 9 isolated lazy groups (entry chunk 2,090 KB -> 89.6 KB, -95.7%), splits TaskPage trackers (1,310 KB -> 340.8 KB, -74.0%), lazy-loads Pelago trilingual overlays, decouples WebP mascot assets from the boot store, and defers terminal WebGL addon loading until a terminal actually opens.',
        summaryZh:
          '通过精确 4 入口可达性图将主渲染启动分块从 556 块（10,674 KB）收敛至 25 块（8,833 KB），零静态循环依赖；将设置页拆分为 9 组独立懒加载分块（入口 2,090 KB → 89.6 KB，-95.7%）、任务页按工单源拆分（1,310 KB → 340.8 KB，-74.0%），延迟加载三语覆盖层与宠物静态图，并移除启动期无条件终端 WebGL 预加载。',
        summaryZhHant:
          '透過精確 4 入口可達性圖將主渲染啟動分塊由 556 塊（10,674 KB）收斂至 25 塊（8,833 KB），零靜態循環相依；將設定頁拆分為 9 組獨立延遲載入分塊（入口 2,090 KB → 89.6 KB，-95.7%）、任務頁依工單來源拆分（1,310 KB → 340.8 KB，-74.0%），延遲載入三語覆蓋層與寵物靜態圖，並移除啟動期無條件終端 WebGL 預載。'
      },
      {
        titleEn: 'Zero-Idle Main Runtime & Opt-In Cloud Quarantine',
        titleZh: '零闲置主进程运行时与云端服务默认隔离',
        titleZhHant: '零閒置主行程執行期與雲端服務預設隔離',
        summaryEn:
          'Recycles the desktop SQLite profile-state writer thread after 60s idle, defers local PTY daemon and hook server spawn until first terminal or agent demand (0 daemons on idle boot), stops boot CLI version probe storms, and silences idle port-scanning, PR polling, automation ticks, and diagnostics probes. Quarantines legacy cloud relay, connector, push, marketplace, and telemetry services behind an opt-in Settings -> Advanced -> Cloud Compatibility switch (default OFF, live toggle without restart, 0 outbound cloud requests on boot).',
        summaryZh:
          '桌面主进程 SQLite 写线程闲置 60 秒自动回收；无终端与存活会话时延迟拉起本地 PTY 守护进程与 Hook 服务（开机常驻守护进程数 = 0）；消除开机 CLI 探测风暴并静默空闲端口扫描、PR 轮询、空任务定时心跳与默认诊断探针；旧版云端中继、连接器、推送网关、插件市场与遥测全部隔离至「设置 → 高级 → 云端兼容模式」（默认关闭、免重启热切换，启动与闲置外连云端请求数 = 0）。',
        summaryZhHant:
          '桌面主行程 SQLite 寫入執行緒閒置 60 秒自動回收；無終端與存活工作階段時延遲啟動本機 PTY 守護行程與 Hook 服務（開機常駐守護行程數 = 0）；消除開機 CLI 探測風暴並靜默閒置連接埠掃描、PR 輪詢、空任務排程心跳與預設診斷探針；舊版雲端中繼、連線器、推播閘道、外掛市集與遙測全面隔離至「設定 → 進階 → 雲端相容模式」（預設關閉、免重啟熱切換，啟動與閒置外連雲端請求數 = 0）。'
      },
      {
        titleEn: 'Unified Company Desk Shell, Two-Tier Mode & Slim Mobile Companion',
        titleZh: '统一公司工作台壳层、两档模式与精简移动端协同',
        titleZhHant: '統一公司工作台殼層、兩檔模式與精簡行動端協同',
        summaryEn:
          'Retires the duplicate Classic Rail shell and legacy nag/tour/feature-wall modals to focus on one crisp Company Desk shell. Consolidates mode controls into a clear Two-Tier Experience Switch — Company Mode (default lean) vs Engineering Mode (full Git/Worktree & IDE tools) — with Zen Focus cleanly decoupled as a pure viewport focus toggle. Slims Mobile Companion to lead side-by-side with LAN/Tailscale QR pairing and Pelago IM Bridge (Feishu / Telegram), hiding dead placeholders and cloud upsells unless Cloud Compatibility is enabled.',
        summaryZh:
          '退役重复的 Classic Rail 旧壳层与历史营销/功能墙/打扰弹窗，专注打磨统一 Company Desk 壳层；将复杂开关收口为清晰的「公司模式（默认精简） / 工程模式（完整 Git 与 IDE 工具）」两档切换，并将禅专注正交解耦为纯视口专注开关；精简移动端协同页，默认并排呈现局域网 / Tailscale 扫码直连与飞书 / Telegram 官方 IM 桥，隐藏失效占位符与云端推广卡片。',
        summaryZhHant:
          '退役重複的 Classic Rail 舊殼層與歷史行銷/功能牆/打擾彈窗，專注打磨統一 Company Desk 殼層；將複雜開關收口為清晰的「公司模式（預設精簡） / 工程模式（完整 Git 與 IDE 工具）」兩檔切換，並將禪專注正交解耦為純視口專注開關；精簡行動端協同頁，預設並排呈現區域網路 / Tailscale 掃碼直連與飛書 / Telegram 官方 IM 橋，隱藏失效佔位符與雲端推廣卡片。'
      }
    ]
  },
  PELAGO_V013_RELEASE_NOTE,
  PELAGO_V012_RELEASE_NOTE,
  PELAGO_V011_RELEASE_NOTE,
  PELAGO_V010_RELEASE_NOTE,
  PELAGO_V009_RELEASE_NOTE,
  ...PELAGO_ARCHIVED_RELEASE_NOTES
] as const

export function getPelagoReleaseNote(version: string): PelagoReleaseNoteEntry | null {
  const normalized = version.trim().replace(/^v/i, '')
  return PELAGO_RELEASE_NOTES.find((entry) => entry.version === normalized) ?? null
}

export function getLatestPelagoReleaseNote(): PelagoReleaseNoteEntry {
  return PELAGO_RELEASE_NOTES[0]
}
