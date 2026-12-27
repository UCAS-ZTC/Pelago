import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0135_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.35',
  tag: 'v0.1.35',
  titleZh: '上级读写与审批生效治理、幕僚长体系重构与实战体验全修复',
  titleZhHant: '上級讀寫與審批生效治理、幕僚長體系重構與實戰體驗全修復',
  titleEn:
    'Hierarchical Read & Staged-Write Governance, Chief Runtime Overhaul & Field-Test Fixes',
  descriptionZh:
    '全面修复一线实战测试发现的全部 5 项界面与交互痛点及 6 项幕僚长组织架构短板：上线「上级直读下级档案 + 写入暂存审批后生效」闭环（支持变更前后对照预览、CAS 防并发覆盖与一键无损回滚、简介同步全员名册、可解释权限矩阵与试运行预览）；根除系统提示词空值渲染漏洞并按岗位层级动态装配，修复已配置幕僚长首轮失忆与外部运行时连接器鉴权断层；统一技能库与工具与集成无框画布，修复 AI 生成部门章程模型自动识别与针对性成员编排，实现对话工具执行记录默认折叠（含异常角标），并推出按岗位最小授权预设、30 分钟默认委派超时、档位健康预警与可选一键团队运营基线初始化。',
  descriptionZhHant:
    '全面修復一線實戰測試發現的全部 5 項介面與互動痛點及 6 項幕僚長組織架構短板：上線「上級直讀下級檔案 + 寫入暫存審批後生效」閉環（支援變更前後對照預覽、CAS 防並發覆寫與一鍵無損回滾、簡介同步全員名冊、可解釋權限矩陣與試運行預覽）；根除系統提示詞空值渲染漏洞並按職位層級動態裝配，修復已設定幕僚長首輪失憶與外部執行環境連線器鑑權斷層；統一技能庫與工具與整合無框畫布，修復 AI 生成部門章程模型自動辨識與針對性成員編排，實現對話工具執行紀錄預設摺疊（含異常角標），並推出按職位最小授權預設、30 分鐘預設委派逾時、檔位健康預警與可選一鍵團隊營運基線初始化。',
  descriptionEn:
    'Resolves all 5 live field-test UX issues and 6 Chief-of-Staff organizational architecture gaps: introduces hierarchical direct READ of subordinate profiles/SOUL/private memory/private skills paired with staged WRITE-then-Approve-to-Activate (side-by-side Before/After diff preview, CAS conflict guard, 1-click rollback, roster description sync, explainable governance matrix, and dry-run preview); eliminates undefined CLI prefixes in system prompts with role-tiered dynamic assembly; fixes configured Chief Turn 1 initialization and cross-runtime connector auth; unifies the Skills Library canvas with Tools & Integrations; repairs AI Department Charter generation with automatic model discovery and member-aware drafting; collapses settled tool calls behind the top-left caret with failed-step badges; and ships role-based least-privilege tool presets, 30m default delegation timeouts, tier health advisories, and opt-in Team Ops Quick-Init.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.35`,
  highlights: [
    {
      titleZh: '上级直读下级档案 + 写入暂存审批后生效（对照预览与一键回滚）',
      titleZhHant: '上級直讀下級檔案 + 寫入暫存審批後生效（對照預覽與一鍵回滾）',
      titleEn: 'Hierarchical direct READ & staged WRITE-then-Approve-to-Activate with diff preview',
      summaryZh:
        '幕僚长与部门负责人可直接查阅直属与下级员工的完整职责说明、一句话简介、私有记忆与私有技能，彻底告别“盲改”；所有写入变更先暂存进审批队列而不动线上版本，审批页清晰呈现修改前/后对照与版本防冲突校验，点击「批准生效」即原子激活新版本并支持一键无损回滚，同时自动同步简介到组织架构与全员名册，配套可解释权限矩阵与试运行预览。',
      summaryZhHant:
        '幕僚長與部門負責人可直接查閱直屬與下級員工的完整職責說明、一句話簡介、私有記憶與私有技能，徹底告別「盲改」；所有寫入變更先暫存進審批佇列而不動線上版本，審批頁清晰呈現修改前／後對照與版本防衝突校驗，點擊「批准生效」即原子啟用新版本並支援一鍵無損回滾，同時自動同步簡介至組織架構與全員名冊，配套可解釋權限矩陣與試運行預覽。',
      summaryEn:
        'Chiefs and department leads can directly inspect subordinate SOUL, description, private memory, and private skills; all writes stage complete candidate versions into the approval queue without touching live files, render side-by-side Before/After diff previews with CAS conflict protection, activate atomically on approval with 1-click rollback, sync descriptions across rosters, and expose an explainable governance matrix plus dry-run preview.'
    },
    {
      titleZh: '幕僚长首轮即入戏、零空值分层提示词与跨运行时连接器互通',
      titleZhHant: '幕僚長首輪即入戲、零空值分層提示詞與跨執行環境連線器互通',
      titleEn: 'Configured Chief Turn 1 boot, zero-undefined tiered prompts & cross-runtime connectors',
      summaryZh:
        '解除已配置身份/职责员工的首轮禁言模板，幕僚长首次对话即按角色设定自然履职；根除系统提示词中命令前缀被渲染为空值的初始化循环缺陷，并按总管/负责人/成员动态装配提示词、剥离冲突旧规则；打通跨运行时会话身份传递，修复外部引擎会话下查询外部连接器被误拒的问题，同时消除多实例端口占用导致的异常退出。',
      summaryZhHant:
        '解除已設定身分／職責員工的首輪禁言範本，幕僚長首次對話即按角色設定自然履職；根除系統提示詞中指令前綴被渲染為空值的初始化循環缺陷，並按總管／負責人／成員動態裝配提示詞、剝離衝突舊規則；打通跨執行環境會話身分傳遞，修復外部引擎會話下查詢外部連線器被誤拒的問題，同時消除多執行個體連接埠佔用導致的異常退出。',
      summaryEn:
        'Removes the blank-starter Turn 1 gag rule for configured roles so Chiefs step into character immediately; eliminates circular-import undefined CLI prefixes and assembles clean role-tiered prompts without conflicting legacy sections; honors transport-bound bot auth across runtimes so connector inspection works seamlessly; and guards multi-instance MV3 bridge port conflicts gracefully.'
    },
    {
      titleZh: '统一技能库画布、智能章程真模型生成、工具默认折叠与最小权限预设',
      titleZhHant: '統一技能庫畫布、智慧章程真模型生成、工具預設摺疊與最小權限預設',
      titleEn: 'Unified Skills Hub, real-model AI charters, folded tool runs & least-privilege presets',
      summaryZh:
        '将技能库无缝融入与工具与集成一致的无框工作台画布并净化残留旧品牌提示文案；AI 生成部门章程自动从「模型路由中心」择优取模、延长生成时限并纳入已选成员名单，准确反馈实际状态而非误报无模型；对话回合结束后全部工具调用自动折叠至左上角小三角（存在异常时醒目标注异常数）；新增按岗位最小权限默认预设、30 分钟默认委派超时、前沿档空池准确提示与可选一键初始化团队运营基线。',
      summaryZhHant:
        '將技能庫無縫融入與工具與整合一致的無框工作台畫布並淨化殘留舊品牌提示文案；AI 生成部門章程自動從「模型路由中心」擇優取模、延長生成時限並納入已選成員名單，準確回饋實際狀態而非誤報無模型；對話回合結束後全部工具呼叫自動摺疊至左上角小三角（存在異常時醒目標註異常數）；新增按職位最小權限預設、30 分鐘預設委派逾時、前沿檔空池準確提示與可選一鍵初始化團隊營運基線。',
      summaryEn:
        'Unifies the Skills Library into the same borderless Company Desk hub canvas as Tools & Integrations and cleans legacy auth copy; upgrades AI Department Charter generation with automatic Model Routing Center discovery, 25s timeout, honest fallback diagnostics, and member-aware drafting; auto-folds all settled tool executions behind the top-left caret with failed-step badges; and introduces least-privilege role tool presets, 30m default delegation timeouts, accurate tier-health advisories, and opt-in Team Ops Quick-Init.'
    }
  ]
}
