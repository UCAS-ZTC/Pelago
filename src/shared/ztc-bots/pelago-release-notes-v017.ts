import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V017_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.7',
  tag: 'v0.1.7',
  titleEn:
    'Verified Agent Pipeline (Phase 2): SOP Pipelines, 0-Token Quality Gates & Model-Swap Eval',
  titleZh: 'SOP 产线编排、0-Token 质量门控与一键换模评估（Verified Agent Pipeline · Phase 2）',
  titleZhHant: 'SOP 產線編排、0-Token 品質門控與一鍵換模評估（Verified Agent Pipeline · Phase 2）',
  descriptionEn:
    'Turns your AI employees into a deterministic production line. Compose Sequential, Parallel fan-out, and bounded Maker-Checker Loop steps across multiple employees, guard every hand-off with 0-Token quality gates (source grounding, JSON conditions, sandboxed shell checks, and human sign-off), and let failed drafts automatically bounce back with the exact ungrounded claims injected as feedback. Replay real historical runs with a cheaper or local model inside a zero-side-effect sandbox to see FinOps savings, grounding delta, and trajectory match before switching — all with zero new dependencies.',
  descriptionZh:
    '把 AI 员工升级为一条确定性的生产线：跨多名员工编排顺序、并行扇出与有界 Maker-Checker 返工循环，每一次交接都由 0-Token 质量门控把关（原文溯源、JSON 条件、沙箱 Shell 检查与人工签核），不合格草稿自动携带具体未落地断言打回重做。还可一键在零副作用沙箱中用更便宜或本地模型重放真实历史运行，换模之前先看清省钱比例、溯源率变化与轨迹匹配度——全程零新增依赖。',
  descriptionZhHant:
    '把 AI 員工升級為一條確定性的生產線：跨多名員工編排循序、平行扇出與有界 Maker-Checker 返工循環，每一次交接都由 0-Token 品質門控把關（原文溯源、JSON 條件、沙箱 Shell 檢查與人工簽核），不合格草稿自動攜帶具體未落地斷言退回重做。亦可一鍵在零副作用沙箱中以更便宜或本機模型重放真實歷史執行，換模之前先看清省錢比例、溯源率變化與軌跡匹配度——全程零新增相依。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.7`,
  highlights: [
    {
      titleEn: 'Declarative SOP Pipelines with Maker-Checker Rework Loops',
      titleZh: '声明式 SOP 产线与 Maker-Checker 自动返工循环',
      titleZhHant: '宣告式 SOP 產線與 Maker-Checker 自動返工循環',
      summaryEn:
        'A native TypeScript state machine runs Sequential, Parallel (0-token join barrier), and bounded Loop steps with pause, resume-with-note, human approval, cancel, and crash-safe resume after host restart. Smart dual-track execution routes text/JSON steps to in-process Model Fabric, tool-heavy coding steps to background employee sessions, and verified-artifact steps to native source-grounded extraction — all under company/department/employee model policies and a per-run USD cost cap.',
      summaryZh:
        '原生 TypeScript 状态机驱动顺序、并行（0-Token 汇合屏障）与有界循环三类编排原语，支持暂停、带指令恢复、人工签核、取消以及宿主重启后断点续跑；智能双轨执行将文本/JSON 步骤交给进程内 Model Fabric 直连、工具型编码步骤交给后台员工会话、可信产物步骤交给原生原文溯源抽取，并全程遵守公司/部门/员工三层模型策略与单次运行美元成本上限。',
      summaryZhHant:
        '原生 TypeScript 狀態機驅動循序、平行（0-Token 匯合屏障）與有界循環三類編排原語，支援暫停、帶指示恢復、人工簽核、取消以及主機重啟後斷點續跑；智慧雙軌執行將文字/JSON 步驟交給行程內 Model Fabric 直連、工具型編碼步驟交給背景員工工作階段、可信產物步驟交給原生原文溯源抽取，並全程遵守公司/部門/員工三層模型策略與單次執行美元成本上限。'
    },
    {
      titleEn: '0-Token Quality Gates & Live Trajectory Inspector',
      titleZh: '0-Token 质量门控与实时运行轨迹检视',
      titleZhHant: '0-Token 品質門控與即時執行軌跡檢視',
      summaryEn:
        'Grounding gates read VerifiedArtifact results to block hallucinated numbers in milliseconds at zero token cost; JSON gates check scores and fields; shell gates bind every argument through environment variables inside workspace-confined directories; human-approval gates sync to the desktop approval center and Feishu/Telegram. The trajectory inspector shows per-iteration pills (Iter 1 ✗ | Iter 2 ✓), injected rework feedback, gate verdicts, cost, and one-click Evidence Drawer jumps.',
      summaryZh:
        '原文溯源门直接读取可信产物核验结果，以 0 Token、毫秒级速度拦截数字幻觉；JSON 门校验评分与字段；Shell 门所有参数经环境变量绑定并限制在工作区目录内执行；人工签核门同步至桌面审批中心与飞书/Telegram。实时轨迹检视器按步骤展示「第 1 轮 ✗ | 第 2 轮 ✓」切换胶囊、自动注入的返工反馈、门控结论与成本，并可一键拉开原文溯源高亮抽屉。',
      summaryZhHant:
        '原文溯源門直接讀取可信產物核驗結果，以 0 Token、毫秒級速度攔截數字幻覺；JSON 門校驗評分與欄位；Shell 門所有參數經環境變數綁定並限制於工作區目錄內執行；人工簽核門同步至桌面審批中心與飛書/Telegram。即時軌跡檢視器依步驟呈現「第 1 輪 ✗ | 第 2 輪 ✓」切換膠囊、自動注入的返工回饋、門控結論與成本，並可一鍵展開原文溯源高亮抽屜。'
    },
    {
      titleEn: '1-Click Model-Swap Replay Eval, 4 Blueprints & Full Ecosystem Wiring',
      titleZh: '一键换模沙箱评估、4 套一键蓝图与全生态联动',
      titleZhHant: '一鍵換模沙箱評估、4 套一鍵藍圖與全生態聯動',
      summaryEn:
        'Replay 1–5 real runs with a cheaper tier or any provider@model (e.g. a local Ollama model) in a dry-run sandbox where Live Cards, Shared Brain, IM alerts, and shell gates are simulated, then compare FinOps savings, grounding delta, trajectory match, and per-case cost. Ships 4 one-click blueprints that auto-match your roster, a zero-graph-library vertical step-spine composer, a new run_pipeline event action with 6 pipeline events, 11 bot pipeline CLI commands, a /pipeline IM command, mobile read access, and sanitized .pelago.json import/export.',
      summaryZh:
        '勾选 1–5 条真实运行，用更便宜档位或任意 provider@model（如本地 Ollama 模型）在干跑沙箱中重放，实时卡片、共享大脑、IM 告警与 Shell 门控全部自动模拟，量化对比 FinOps 省钱比例、溯源率变化、轨迹匹配度与逐条成本；同时提供 4 套自动匹配员工角色的一键蓝图、零图库依赖的垂直步骤脊柱编排器、事件联动 run_pipeline 动作与 6 类产线事件、11 条 bot pipeline CLI、飞书/Telegram /pipeline 指令、移动端只读查看及脱敏 .pelago.json 导入导出。',
      summaryZhHant:
        '勾選 1–5 條真實執行，以更便宜檔位或任意 provider@model（如本機 Ollama 模型）於乾跑沙箱中重放，即時卡片、共享大腦、IM 告警與 Shell 門控全部自動模擬，量化比較 FinOps 省錢比例、溯源率變化、軌跡匹配度與逐條成本；同時提供 4 套自動匹配員工角色的一鍵藍圖、零圖庫相依的垂直步驟脊柱編排器、事件聯動 run_pipeline 動作與 6 類產線事件、11 條 bot pipeline CLI、飛書/Telegram /pipeline 指令、行動端唯讀檢視及脫敏 .pelago.json 匯入匯出。'
    }
  ]
}
