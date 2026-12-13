// In-app trilingual release note entry for Pelago v0.1.16.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0116_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.16',
  tag: 'v0.1.16',
  titleEn:
    'Critical Hotfix: Full Chinese UI Catalog Restore & Org Chart Department Hiring Crash Fix',
  titleZh: '紧急热修复：修复全界面中文词典失效与组织架构新建员工崩溃卡死故障',
  titleZhHant: '緊急熱修復：修復全介面中文詞典失效與組織架構新增員工崩潰卡死故障',
  descriptionEn:
    'Fixes two critical regressions from v0.1.14–v0.1.15: restores full Simplified and Traditional Chinese base catalog loading (26,000+ strings) so every page, modal, template, and error surface matches your configured UI language; eliminates the Zustand snapshot infinite-loop crash when clicking New Employee inside any Org Chart department; isolates modal error boundaries with automatic close recovery; and resets page error boundaries cleanly across all Company Mode sections.',
  descriptionZh:
    '紧急修复 v0.1.14–v0.1.15 两项严重缺陷：彻底修复渲染端语言加载竞态导致简/繁中文 26,000+ 条基础文案静默跳过、界面大面积显示英文的问题；彻底消除在组织架构部门中点击「新建员工」触发的 Zustand 无限重渲染崩溃，将弹窗移入独立防崩溃边界并修复切页错误边界重置，防止单次弹窗异常拖垮整个工作台。',
  descriptionZhHant:
    '緊急修復 v0.1.14–v0.1.15 兩項嚴重缺陷：徹底修復渲染端語言載入競態導致簡／繁中文 26,000+ 條基礎文案靜默跳過、介面大面積顯示英文的問題；徹底消除於組織架構部門中點擊「新增員工」觸發的 Zustand 無限重渲染崩潰，將彈窗移入獨立防崩潰邊界並修復切頁錯誤邊界重置，防止單次彈窗異常拖垮整個工作台。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.16`,
  highlights: [
    {
      titleEn: 'Full Chinese & Traditional Chinese UI Translation Restored',
      titleZh: '彻底恢复全界面简/繁中文翻译（消除中英混杂）',
      titleZhHant: '徹底恢復全介面簡／繁中文翻譯（消除中英混雜）',
      summaryEn:
        'Fixes a premature loaded-flag race in renderer i18n that skipped installing zh.json and zh-Hant.json base catalogs, fills all remaining missing Chinese keys across 236 Pelago UI files, and adds real-catalog automated CI tests.',
      summaryZh:
        '修复渲染端 i18n 提前标记已加载导致 zh.json 与 zh-Hant.json 基础词典被跳过的缺陷，补齐全部 236 个 Pelago 界面文件零缺漏中文文案，并纳入真实词典加载自动化 CI 回归测试。',
      summaryZhHant:
        '修復渲染端 i18n 提前標記已載入導致 zh.json 與 zh-Hant.json 基礎詞典被跳過的缺陷，補齊全部 236 個 Pelago 介面檔案零缺漏中文文案，並納入真實詞典載入自動化 CI 回歸測試。'
    },
    {
      titleEn: 'Org Chart Department "New Employee" Crash & Stuck Page Recovery Fixed',
      titleZh: '修复组织架构部门内「新建员工」崩溃与全页报错卡死',
      titleZhHant: '修復組織架構部門內「新增員工」崩潰與全頁報錯卡死',
      summaryEn:
        'Replaces the uncached object-returning Zustand selector in BotTemplatesDialog with stable modalData + useMemo, guards empty host lists, isolates modal ErrorBoundaries with auto-close recovery, and scopes page ErrorBoundary resets to active Company Mode sections and Shared Brain tabs.',
      summaryZh:
        '修复 BotTemplatesDialog 在 Zustand 选择器中返回新对象触发的无限重渲染崩溃与离线主机空数组防护；将弹窗错误边界与主页面彻底解耦（异常自动关闭并提示，绝不卡死其他页面），并将公司模式全部子页纳入错误边界自动重置。',
      summaryZhHant:
        '修復 BotTemplatesDialog 於 Zustand 選擇器中回傳新物件觸發的無限重渲染崩潰與離線主機空陣列防護；將彈窗錯誤邊界與主頁面徹底解耦（異常自動關閉並提示，絕不卡死其他頁面），並將公司模式全部子頁納入錯誤邊界自動重置。'
    }
  ]
}
