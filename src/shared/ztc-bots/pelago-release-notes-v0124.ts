// In-app trilingual release note entry for Pelago v0.1.24.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0124_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.24',
  tag: 'v0.1.24',
  titleEn:
    'Executive Atelier UI Redesign: Sidebar-Docked Status Card & Full-Canvas Adaptive Workbenches',
  titleZh: '桌面端 Executive Atelier 视觉重塑：侧栏一体状态卡与全画幅自适应工作台',
  titleZhHant: '桌面端 Executive Atelier 視覺重塑：側欄一體狀態卡與全畫幅自適應工作台',
  descriptionEn:
    'Elevates Pelago’s desktop visual hierarchy and eliminates wide-screen voids across the Company Desk shell, Briefing, Shared Brain, Org Chart, SOP Pipelines, and Automation Events. Replaces the empty 1920px bottom dock tray in default Company Mode with a sleek 2-row Sidebar-Docked Status & Mode card (+42px stage height, automatic floating-capsule fallback when collapsed, classic 24px bar preserved). Transforms Briefing empty state into a full-canvas Executive Launcher (96%×97% fill), upgrades SOP Pipelines to a symmetric 4×2 blueprint + custom compose grid with a full-height Run Trajectory rail, and adds 4 clickable starter rule templates plus a full-height Live Event Stream to Automation Events.',
  descriptionZh:
    '全面重塑 Pelago 桌面端 Executive Atelier 三层视觉层次并根治宽屏空白空缺。默认公司模式取消 1920px 两侧空旷的底部状态条，将模型路由中心、实时员工脉搏与模式切换整合为左侧栏底部一体状态卡（主舞台净增 +42px 高度，侧栏折叠自动回退悬浮胶囊，经典 24px 底栏完整保留）；简报空态升级为全画幅自适应启动工作台（96%×97% 填充）；共享大脑 6 个子页统一去嵌套卡片、收口右侧单一检查器并补全空态与筛选重置；SOP 产线升级为对称 4×2 蓝图+自定义编排网格与全高「近期运行」轨迹栏；事件联动新增 4 个一键预填规则模板并拉伸左右双栏至 97% 舞台满高。',
  descriptionZhHant:
    '全面重塑 Pelago 桌面端 Executive Atelier 三層視覺層次並根治寬螢幕空白空缺。預設公司模式取消 1920px 兩側空曠的底部狀態列，將模型路由中心、即時員工脈搏與模式切換整合為左側欄底部一體狀態卡（主舞台淨增 +42px 高度，側欄摺疊自動回退懸浮膠囊，經典 24px 底列完整保留）；簡報空態升級為全畫幅自適應啟動工作台（96%×97% 填充）；共享大腦 6 個子頁統一去巢狀卡片、收口右側單一檢查器並補齊空態與篩選重設；SOP 產線升級為對稱 4×2 藍圖＋自訂編排網格與全高「近期執行」軌跡欄；事件聯動新增 4 個一鍵預填規則範本並拉伸左右雙欄至 97% 舞台滿高。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.24`,
  highlights: [
    {
      titleEn: 'Sidebar-Docked Status & Mode Card (0px Empty Bottom Strip)',
      titleZh: '侧栏底部一体状态卡（0px 底部空条 + 42px 主舞台增高）',
      titleZhHant: '側欄底部一體狀態卡（0px 底部空列 + 42px 主舞台增高）',
      summaryEn:
        'Docks Model Routing Center, live employee readiness, attention badges, and Company/Engineering/Zen mode switching cleanly inside the expanded left sidebar footer when no external CLI quota meters are active — reclaiming 42px of vertical stage height with zero wasted horizontal flanks. Automatically falls back to the bottom-left frosted capsule when the sidebar collapses to rail/hidden, expands to a full quota bar when external CLI meters are enabled, and keeps the classic 24px compact bar intact.',
      summaryZh:
        '默认公司模式未开启外部 CLI 额度条时，将模型路由中心、在线/运行中员工数、待办提醒与体验模式菜单直接融入左侧展开侧栏底部，主舞台高度净增 42px 且彻底告别宽屏底栏两侧空白；侧栏折叠或隐藏时自动回退左下角悬浮胶囊，开启外部 CLI 额度条时自动展开完整额度栏，并完整保留经典 24px 紧凑底栏模式。',
      summaryZhHant:
        '預設公司模式未開啟外部 CLI 額度條時，將模型路由中心、線上／執行中員工數、待辦提醒與體驗模式選單直接融入左側展開側欄底部，主舞台高度淨增 42px 且徹底告別寬螢幕底列兩側空白；側欄摺疊或隱藏時自動回退左下角懸浮膠囊，開啟外部 CLI 額度條時自動展開完整額度列，並完整保留經典 24px 精簡底列模式。'
    },
    {
      titleEn: 'Full-Canvas Briefing Launcher, Symmetric 4×2 SOP Pipelines & Starter Event Templates',
      titleZh: '全画幅简报工作台、对称 4×2 SOP 产线与事件规则快捷模板',
      titleZhHant: '全畫幅簡報工作台、對稱 4×2 SOP 產線與事件規則快捷範本',
      summaryEn:
        'Replaces the small centered Briefing empty card with an adaptive two-row Executive Workspace Launcher (Hero + 4-step clickable Quick Launch Checklist on top, 3 full-height Capability cards below). Upgrades SOP Pipelines to a symmetric 4×2 grid (7 built-in blueprints + 8th Custom Compose / Import JSON card with zero orphan slots or CJK title truncation) paired with a full-height Recent Runs rail and live summary strip. Upgrades Automation Events with 4 clickable real rule presets that pre-fill the rule editor, a collapsible OFF local webhook card with Port access, and a full-height Live Event Stream with direct Test Event emission.',
      summaryZh:
        '简报空态重构为上下黄金比例的全画幅启动工作台（上半区 Hero + 4 步可点击快速启动清单，下半区 3 张全高能力工作台卡片）；SOP 产线改为宽卡双列并补充第 8 张「编排自定义 SOP 流水线 / 导入 JSON」卡片消除孤立空位与标题截断，右侧「近期运行」满高对齐并顶置实时统计条；事件联动空态内置 4 个可一键预填规则编辑器的真实模板、可展开端口配置的折叠态本地 Webhook 卡以及全高「实时事件流」与直达测试按钮。',
      summaryZhHant:
        '簡報空態重構為上下黃金比例的全畫幅啟動工作台（上半區 Hero + 4 步可點擊快速啟動清單，下半區 3 張全高能力工作台卡片）；SOP 產線改為寬卡雙欄並補充第 8 張「編排自訂 SOP 流水線／匯入 JSON」卡片消除孤立空位與標題截斷，右側「近期執行」滿高對齊並頂置即時統計條；事件聯動空態內建 4 個可一鍵預填規則編輯器的真實範本、可展開連接埠設定的摺疊態本機 Webhook 卡以及全高「即時事件流」與直達測試按鈕。'
    },
    {
      titleEn: 'Shared Brain & Org Chart Atelier Polish & Responsive Surface System',
      titleZh: '共享大脑全量满屏统一、组织架构层次升级与三层视觉材质体系',
      titleZhHant: '共享大腦全量滿螢幕統一、組織架構層次升級與三層視覺材質體系',
      summaryEn:
        'Refines Archipelago Light/Dark 3-tier surface tokens (--sidebar / --background / --card) and Tailwind-v4-layered .pelago-surface-card / .pelago-hero-card / .pelago-empty-stage utilities without overriding focus/selection rings. Consolidates the Shared Brain right rail into one crisp unified Inspector card, removes box-in-box nesting and dashed wireframe empty states across all 6 Shared Brain tabs, hides duplicate TopBar Memory CTA and empty Credential Vault filter chrome (with Reset Filters wiring), elevates L0 Founder / L1 Chief / 2px connectors in Org Chart, and fixes dark-mode segmented tab contrast across 1280×720 and 1920×1080.',
      summaryZh:
        '精调 Archipelago 浅/深三层表面色阶并将卡片与空态材质纳入 Tailwind v4 `@layer components` 避免覆盖焦点环与选中态；共享大脑 6 个子页彻底移除框中框与虚线线框空态，右侧栏收口为单一统一检查器并隐藏重复顶栏按钮及空凭据库冗余筛选条（补齐清空筛选）；组织架构强化 L0/L1 节点层级与 2px 连线、优化右侧三卡治理栏，并全面修复深色模式分段标签对比度及 1280×720 窄屏适配。',
      summaryZhHant:
        '精調 Archipelago 淺／深三層表面色階並將卡片與空態材質納入 Tailwind v4 `@layer components` 避免覆蓋焦點環與選取態；共享大腦 6 個子頁徹底移除框中框與虛線線框空態，右側欄收口為單一統一檢查器並隱藏重複頂列按鈕及空憑據庫冗餘篩選條（補齊清除篩選）；組織架構強化 L0／L1 節點層級與 2px 連線、最佳化右側三卡治理欄，並全面修復深色模式分段分頁對比度及 1280×720 窄螢幕適配。'
    }
  ]
}
