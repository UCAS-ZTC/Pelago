import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0110_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.10',
  tag: 'v0.1.10',
  titleEn:
    'v0.1.9 Special Hotfix: Full CI & Offline Gates, SOP Run Inputs, Scoped A2A Tokens & Direct Multimodal/Compaction',
  titleZh:
    'v0.1.9 特别修复版：全量 CI 与离线门禁、SOP 运行入参、A2A 最小权限令牌与 Direct 多模态/压缩',
  titleZhHant:
    'v0.1.9 特別修復版：全量 CI 與離線門禁、SOP 執行入參、A2A 最小權限權杖與 Direct 多模態/壓縮',
  descriptionEn:
    'Special hotfix following v0.1.9: upgrades CI to cover all Pelago core/UI suites and 5 static gates, makes agent CLI update checks opt-in offline-first with bounded HTTP lookups, adds SOP Pipeline runtime input dialogs and defaultState editors, exposes A2A publicBaseUrl and least-privilege token scopes/quotas, equips Pelago Direct with magic-byte-verified image attachments, 0-token context compaction, and visible MCP failure notices, and splits 3 legacy oversized files (0 new npm deps).',
  descriptionZh:
    '针对 v0.1.9 的紧急特别修复版：全面升级 CI 覆盖全部核心/UI 测试与 5 项静态门禁，将 Agent CLI 更新检测设为默认关闭的离线优先模式并加固 HTTP 拉取，补齐 SOP 产线运行入参弹窗与 defaultState 编辑器、跨团队 A2A 对外根 URL 与最小权限令牌白名单/额度，为 Pelago Direct 新增安全多模态图片附件、0-Token 确定性上下文压缩与 MCP 故障可见提示，并拆分 3 个遗留超长文件（0 新增依赖）。',
  descriptionZhHant:
    '針對 v0.1.9 的緊急特別修復版：全面升級 CI 涵蓋全部核心/UI 測試與 5 項靜態門禁，將 Agent CLI 更新偵測設為預設關閉的離線優先模式並加固 HTTP 抓取，補齊 SOP 產線執行入參對話框與 defaultState 編輯器、跨團隊 A2A 對外根 URL 與最小權限權杖白名單/額度，為 Pelago Direct 新增安全多模態圖片附件、0-Token 確定性上下文壓縮與 MCP 故障可見提示，並拆分 3 個遺留超長檔案（0 新增相依）。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.10`,
  highlights: [
    {
      titleEn: 'Full Pelago CI Gates & Default-Offline CLI Update Hardening',
      titleZh: '全量 Pelago CI 门禁与默认离线 CLI 更新加固',
      titleZhHant: '全量 Pelago CI 門禁與預設離線 CLI 更新加固',
      summaryEn:
        'Expands Pelago Core CI to all Pelago backend/CLI/React UI test suites plus all 5 static lint/ast-grep gates, defaults checkAgentCliUpdates to false (opt-in), and enforces redirect:error, 256 KiB streaming caps, strict version/package validation, and prototype-pollution guards across release lookups.',
      summaryZh:
        'CI 全面接入所有 Pelago 后端、CLI 与 React UI 回归测试及 5 项静态门禁；默认关闭后台 Agent CLI 更新探测以适配离线/内网环境，并统一加固外部版本拉取的防重定向、流式体积上限与路径穿越校验。',
      summaryZhHant:
        'CI 全面接入所有 Pelago 後端、CLI 與 React UI 回歸測試及 5 項靜態門禁；預設關閉背景 Agent CLI 更新探測以適配離線/內網環境，並統一加固外部版本抓取的防重新導向、串流體積上限與路徑穿越校驗。'
    },
    {
      titleEn: 'SOP Runtime Input Dialog, defaultState Editor & Scoped A2A Tokens',
      titleZh: 'SOP 运行入参弹窗、默认状态编辑器与 A2A 最小权限令牌',
      titleZhHant: 'SOP 執行入參對話框、預設狀態編輯器與 A2A 最小權限權杖',
      summaryEn:
        'Running SOP pipelines with {{input.*}} prompts for inputs with local desktop file browsing and defaultState prefill/runtime fallback. Cross-Team A2A adds publicBaseUrl/companyDescription settings, fail-closed per-token skill allowlists, rate/cost quotas, and scope-filtered pairing summaries.',
      summaryZh:
        '运行含 {{input.*}} 的 SOP 产线时自动弹出入参表单（支持本地文件选择与 defaultState 预填/运行时兜底），Composer 新增默认状态编辑器；跨团队 A2A 补齐对外根 URL、组织简介、按技能白名单与速率/花费额度签发最小权限令牌。',
      summaryZhHant:
        '執行含 {{input.*}} 的 SOP 產線時自動彈出入參表單（支援本機檔案選擇與 defaultState 預填/執行期兜底），Composer 新增預設狀態編輯器；跨團隊 A2A 補齊對外根 URL、組織簡介、依技能白名單與速率/花費額度簽發最小權限權杖。'
    },
    {
      titleEn: 'Pelago Direct Multimodal Images, 0-Token Compaction & Visible MCP Notices',
      titleZh: 'Pelago Direct 多模态图片、0-Token 上下文压缩与 MCP 故障提示',
      titleZhHant: 'Pelago Direct 多模態圖片、0-Token 上下文壓縮與 MCP 故障提示',
      summaryEn:
        'Adds TOCTOU-pinned, magic-byte-verified image attachments (local & inline data URLs), deterministic 0-token compaction with replay secret scrubbing on >180 KB histories, visible journal notices for MCP failures/attachment warnings/compaction, 4 new UI component test suites, and 3 legacy file splits.',
      summaryZh:
        '为 Pelago Direct 新增魔数校验与防 TOCTOU/SSRF 的本地及内联图片附件、超 180 KB 自动 0-Token 确定性上下文压缩与回放密钥二次脱敏，以及 MCP 启动失败/附件跳过/压缩触发的对话内可见提示，并新增 4 组前端组件测试与 3 个超长文件拆分。',
      summaryZhHant:
        '為 Pelago Direct 新增魔數校驗與防 TOCTOU/SSRF 的本機及內聯圖片附件、超 180 KB 自動 0-Token 確定性上下文壓縮與回放金鑰二次脫敏，以及 MCP 啟動失敗/附件略過/壓縮觸發的對話內可見提示，並新增 4 組前端元件測試與 3 個超長檔案拆分。'
    }
  ]
}
