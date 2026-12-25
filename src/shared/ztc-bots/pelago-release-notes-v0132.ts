import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0132_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.32',
  tag: 'v0.1.32',
  titleZh: '第四波全面收官（R4-2 / R4-3）与九轮全维度深度审计 117 项清零',
  titleZhHant: '第四波全面收官（R4-2 / R4-3）與九輪全維度深度審計 117 項清零',
  titleEn:
    'Wave 4 Complete (R4-2 / R4-3) & 9-Round Recursive Reality Audit (117 Issues Resolved)',
  descriptionZh:
    '完整收官第四波（R4-2 统一加密防丢稿 / Nebula Aura 多窗口与移动端视觉统一 / 全仓品牌与「模型路由中心」术语净化；R4-3 Windows 安装包升级事务性回滚、跨平台与移动端品牌对齐、全仓零 lint 债与历史隐私护城河），并连续完成九轮递归全维度深度真实性审计与修复，逐项清零 117 项功能、安全、宣传差距、易用性、双主题视觉与性能可靠性问题。',
  descriptionZhHant:
    '完整收官第四波（R4-2 統一加密防丟稿／Nebula Aura 多視窗與行動端視覺統一／全倉品牌與「模型路由中心」術語淨化；R4-3 Windows 安裝包升級事務性回滾、跨平台與行動端品牌對齊、全倉零 lint 債與歷史隱私護城河），並連續完成九輪遞迴全維度深度真實性審計與修復，逐項清零 117 項功能、安全、宣傳差距、易用性、雙主題視覺與效能可靠性問題。',
  descriptionEn:
    'Completes Wave 4 (R4-2 unified encrypted drafts with server CAS, Nebula Aura multi-window/mobile alignment, and full Pelago / Model Routing Center terminology hygiene; R4-3 transactional Windows installer upgrade rollback, cross-platform/mobile branding, zero lint debt, and commit-range privacy moat), followed by 9 recursive full-product reality audit rounds resolving all 117 findings across security, collaboration, IDE/remote parity, UX, dual-theme visuals, and performance.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.32`,
  highlights: [
    {
      titleZh: '统一防丢稿、Nebula Aura 全端视觉与 Windows 升级事务性回滚（R4-2 / R4-3）',
      titleZhHant: '統一防丟稿、Nebula Aura 全端視覺與 Windows 升級事務性回滾（R4-2 / R4-3）',
      titleEn: 'Unified encrypted drafts, Nebula Aura parity & transactional Windows rollback',
      summaryZh:
        '全量 7 类核心编辑器统一接入加密防丢稿与并发保存保护；Nebula Aura 浅色/暗紫默认主题实现多窗口实时同步、零白屏闪屏与移动端高对比度升级；Windows 安装包升级前自动备份、校验失败完整回滚且静默异常不阻塞，同步完成 macOS/Linux/移动端 Pelago 品牌统一与历史提交隐私防泄露扫描。',
      summaryZhHant:
        '全量 7 類核心編輯器統一接入加密防丟稿與並發儲存保護；Nebula Aura 淺色／暗紫預設主題實現多視窗即時同步、零白屏閃屏與行動端高對比升級；Windows 安裝包升級前自動備份、校驗失敗完整回滾且靜默異常不阻塞，同步完成 macOS／Linux／行動端 Pelago 品牌統一與歷史提交隱私防洩漏掃描。',
      summaryEn:
        'Unifies encrypted draft recovery and CAS conflict guards across all 7 editors; aligns Nebula Aura Light/Violet across multi-window desktop and WCAG AA mobile with zero editor/terminal flash; adds transactional Windows NSIS upgrade backup/rollback and cross-platform/mobile Pelago branding.'
    },
    {
      titleZh: '全链路安全纵深加固：传输层最小权限、全通道默认拒绝与凭据零外泄',
      titleZhHant: '全鏈路安全縱深加固：傳輸層最小權限、全通道預設拒絕與憑證零外洩',
      titleEn: 'Defense-in-depth security: least-privilege RPC scopes, IPC ratchet & secret isolation',
      summaryZh:
        '全面收紧桌面通道与全部内部服务的调用方鉴权，建立全仓默认拒绝防线；彻底封堵跨源密钥迁移、工作区与远程 SSH 敏感文件/命令注入绕过、代理内网探测与不可信文档注入；受控浏览器按部门/员工独立分区并强制拦截支付与验证码操作，同时完整保障无头 WSL 2/SSH 远端桌面与空间窗口正常协作。',
      summaryZhHant:
        '全面收緊桌面通道與全部內部服務的呼叫方驗證，建立全倉預設拒絕防線；徹底封堵跨來源金鑰遷移、工作區與遠端 SSH 敏感檔案／指令注入繞過、代理內網探測與不可信文件注入；受控瀏覽器按部門／員工獨立分區並強制攔截支付與驗證碼操作，同時完整保障無頭 WSL 2／SSH 遠端桌面與空間視窗正常協作。',
      summaryEn:
        'Enforces whole-app default-deny IPC sender trust (with Space window parity) and least-privilege transport scopes for bot-cli/browser/plugin callers across all RPC domains; closes key origin-binding, sensitive-file/SSH RCE, proxy SSRF, and binary secret-scan gaps; isolates controlled browser profiles per department/employee while preserving headless WSL 2/SSH management.'
    },
    {
      titleZh: '协同、工程 IDE、双主题体验与首屏性能全面打磨（九轮 117 项清零）',
      titleZhHant: '協同、工程 IDE、雙主題體驗與首屏效能全面打磨（九輪 117 項清零）',
      titleEn: 'Collaboration, Engineering IDE, UX/i18n polish & 52% smaller boot bundle',
      summaryZh:
        '原生双向同事协同彻底消除终端审批死锁，作战室多人并行交接与失败恢复稳定收敛；打通远程 SSH/WSL 2 无损编码保存、办公文档预览与先预检后合并；修复模型路由中心异常 HTML 故障切换与精准成本归因；首屏主包体积直降 52% 并补齐局部容错隔离，全面修复窄屏叠压、首次聘用中文引导、设置单侧栏与三语词库一致性。',
      summaryZhHant:
        '原生雙向同事協同徹底消除終端審批死鎖，作戰室多人並行交接與失敗恢復穩定收斂；打通遠端 SSH／WSL 2 無損編碼儲存、辦公文件預覽與先預檢後合併；修復模型路由中心異常 HTML 故障切換與精準成本歸因；首屏主包體積直降 52% 並補齊局部容錯隔離，全面修復窄螢幕疊壓、首次聘用中文引導、設定單側欄與三語詞庫一致性。',
      summaryEn:
        'Replaces shell colleague handoffs with native bidirectional teammate_send/teammate_reply, fixes War-Room concurrent fan-out and failure recovery, completes remote SSH/WSL 2 lossless encoding and preflight-before-commit merge, adds HTTP-200 HTML failover and accurate FinOps attribution, cuts renderer boot chunk size by 52% with ErrorBoundaries, and resolves all dual-theme, 1100x760 layout, Settings search, and trilingual localization gaps.'
    }
  ]
}
