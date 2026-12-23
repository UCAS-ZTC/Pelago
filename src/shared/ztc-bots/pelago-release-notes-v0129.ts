import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0129_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.29',
  tag: 'v0.1.29',
  titleZh: '第一波架构补全收官：研究级联网与识图、桌面独立定时运转、诚实账本与冲突可恢复回滚',
  titleZhHant: '第一波架構補全收官：研究級聯網與識圖、桌面獨立排程運轉、誠實帳本與衝突可恢復回滾',
  titleEn:
    'Wave 1 Complete: Research-Grade Web & Vision OCR, Autonomous Desktop Operations, Honest FinOps & Conflict-Safe Rollback',
  descriptionZh:
    '完整交付第一波四大核心架构升级（R1-1 ～ R1-4）：多官方搜索源（含 Exa）与三通道网页读取/真实原文核验、纯图扫描 PDF 视觉识图与长文档目录索引、纯桌面原生定时经营简报与白日补跑记忆及蓝图一键启活、以及双语分层路由、单模型诚实账本、冲突先备份再强制回滚与事件规则实时工具授信防呆。',
  descriptionZhHant:
    '完整交付第一波四大核心架構升級（R1-1 ～ R1-4）：多官方搜尋源（含 Exa）與三通道網頁讀取／真實原文核驗、純圖掃描 PDF 視覺識圖與長文件目錄索引、純桌面原生排程經營簡報與白日補跑記憶及藍圖一鍵啟活、以及雙語分層路由、單模型誠實帳本、衝突先備份再強制回滾與事件規則即時工具授信防呆。',
  descriptionEn:
    'Completes all four Wave 1 core architecture upgrades (R1-1 through R1-4): pluggable search engines (Brave, Tavily, Exa, Serper, Bocha, SearXNG) with 3-channel web reading and snapshot grounding; Vision OCR fallback for scanned PDFs with long-document indexing; standalone desktop scheduled briefings, daytime memory catch-up, and 1-click blueprint activation; plus bilingual difficulty routing, honest FinOps savings, conflict-safe backup-and-restore rollback, and foolproof event rule trust guards.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.29`,
  highlights: [
    {
      titleZh: '研究级联网引擎、扫描件视觉识图与长文档索引（R1-1 / R1-2）',
      titleZhHant: '研究級聯網引擎、掃描件視覺識圖與長文件索引（R1-1／R1-2）',
      titleEn: 'Research-grade web search, scanned PDF Vision OCR & long-doc maps',
      summaryZh:
        '支持 Brave / Tavily / Exa / Serper / 博查 / 自建 SearXNG 搜索源与一键测活，打通静态截断、PDF 直链与离屏动态渲染三通道，并对网页快照执行真实句级原文核验；纯图扫描 PDF 自动走隔离视觉识图并标注来源，超长 PDF 与多表 Excel 首读输出目录/工作表导引地图。',
      summaryZhHant:
        '支援 Brave／Tavily／Exa／Serper／博查／自建 SearXNG 搜尋源與一鍵測活，打通靜態截斷、PDF 直連與離屏動態渲染三通道，並對網頁快照執行真實句級原文核驗；純圖掃描 PDF 自動走隔離視覺識圖並標註來源，超長 PDF 與多表 Excel 首讀輸出目錄／工作表導引地圖。',
      summaryEn:
        'Adds pluggable search providers (including Exa and self-hosted SearXNG) with live health tests, 3-channel web reading (static, direct PDF/Office, offscreen JS), and claim-level snapshot verification; automatically runs isolated Vision OCR on scanned PDFs with clear provenance badges and emits page/sheet outline maps for long documents.'
    },
    {
      titleZh: '桌面原生定时简报、白日自适应补跑记忆与蓝图一键启活（R1-3）',
      titleZhHant: '桌面原生排程簡報、白日自適應補跑記憶與藍圖一鍵啟活（R1-3）',
      titleEn: 'Standalone desktop briefings, daytime memory catch-up & 1-click blueprint activation',
      summaryZh:
        '纯桌面用户无需配置 IM 即可定时生成每日/每周经营简报（支持开机错过补跑与 IM 零重复复用）；实战记忆解除凌晨 3～8 点限制支持白天开机空闲补跑，总助暂停自动降级由在岗主管接棒；蓝图部署后一键武装每日晨报并试跑首条示范产线。',
      summaryZhHant:
        '純桌面使用者無需設定 IM 即可排程產生每日／每週經營簡報（支援開機錯過補跑與 IM 零重複複用）；實戰記憶解除凌晨 3～8 點限制支援白天開機閒置補跑，總助暫停自動降級由在崗主管接棒；藍圖部署後一鍵武裝每日晨報並試跑首條示範產線。',
      summaryEn:
        'Runs scheduled daily/weekly briefings natively on desktop with missed-wake catch-up and zero-duplication IM reuse; upgrades combat memory distillation to catch up during daytime idle after laptop wake with automatic fallback when the Chief of Staff is paused; adds a 1-click post-blueprint activation flow.'
    },
    {
      titleZh: '双语分层路由、诚实省钱账本、冲突先备再回滚与事件规则防呆（R1-4）',
      titleZhHant: '雙語分層路由、誠實省錢帳本、衝突先備再回滾與事件規則防呆（R1-4）',
      titleEn: 'Bilingual routing, honest FinOps, conflict-safe rollback & event trust guards',
      summaryZh:
        '扩展中英文任务复杂度识别并默认开启失败自动升档，补齐流式中断用量落账；单模型直连如实标注「单模型直连（未开启多档分流）」告别虚假省钱比例；文件回滚冲突弹出脱敏差异并支持先私有备份再强制恢复（附可逆审计），终端审计诚实列出文件变动；事件编辑器保存前实时检测工具步骤与未授信主题并提供一键修复。',
      summaryZhHant:
        '擴展中英文任務複雜度識別並預設開啟失敗自動升檔，補齊串流中斷用量落帳；單模型直連如實標註「單模型直連（未開啟多檔分流）」告別虛假省錢比例；檔案回滾衝突彈出脫敏差異並支援先私有備份再強制復原（附可逆稽核），終端機稽核誠實列出檔案變動；事件編輯器儲存前即時偵測工具步驟與未授信主題並提供一鍵修復。',
      summaryEn:
        'Expands EN/ZH difficulty routing with default-ON failure escalation and stream-abort partial accounting; replaces fabricated single-model savings with honest baseline reconciliation; adds scrubbed conflict diff preview with private backup-then-restore rollback and terminal file-change audit boxes; and surfaces real-time tool-trust warnings with 1-click fixes in the Event Rule Editor.'
    }
  ]
}
