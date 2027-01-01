import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0224_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.2.24',
  tag: 'v0.2.24',
  titleZh: '原话逐级下发，出了问题有人处理',
  titleZhHant: '原話逐級下發，出了問題有人處理',
  titleEn: 'Your Words on Every Level, Trouble Finds Whoever Is Responsible',
  descriptionZh:
    '改进员工协作，一件事的全部情况集中在一页，额度用完时自动换模型继续。',
  descriptionZhHant:
    '改進員工協作，一件事的全部情況集中在一頁，額度用完時自動換模型繼續。',
  descriptionEn:
    'Better teamwork of employees, one page per matter, and work that goes on when an account has no quota left.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.2.24`,
  highlights: [
    {
      titleZh: '原话逐级下发，改动同时到达',
      titleZhHant: '原話逐級下發，改動同時到達',
      titleEn: 'Your words reach every level',
      summaryZh:
        '每一级员工都看到你的原话，上级只补充自己的部分。中途更改要求，正在做这件事的员工同时收到。任务可以接着另一项任务自动开始。',
      summaryZhHant:
        '每一級員工都看到你的原話，上級只補充自己的部分。中途更改要求，正在做這件事的員工同時收到。任務可以接著另一項任務自動開始。',
      summaryEn:
        'Employees on every level read the order as you said it. A change reaches everybody at work on it at the same time, and a task can begin by itself when the one before it is handed in.'
    },
    {
      titleZh: '出了问题，负责的员工自动处理',
      titleZhHant: '出了問題，負責的員工自動處理',
      titleEn: 'Whoever is responsible acts by themselves',
      summaryZh:
        '定时任务失败或没有执行、员工工作中断时，自动通知负责的员工。员工忙时，你的消息排队等候，旁边的图标可以打断。',
      summaryZhHant:
        '定時任務失敗或沒有執行、員工工作中斷時，自動通知負責的員工。員工忙時，你的訊息排隊等候，旁邊的圖示可以打斷。',
      summaryEn:
        'When a scheduled task fails or does not run, or work breaks off, the responsible employee is told at once. Your message waits while an employee is busy; the icon beside it interrupts.'
    },
    {
      titleZh: '事项详情',
      titleZhHant: '事項詳情',
      titleEn: 'Matter details',
      summaryZh:
        '状态、分工、等待、进展、文件和花费集中在一页。终止事项时，分派给其他员工的部分一起停止。',
      summaryZhHant:
        '狀態、分工、等待、進展、檔案和花費集中在一頁。終止事項時，分派給其他員工的部分一起停止。',
      summaryEn:
        'State, assignments, waits, progress, files and cost on one page. Stopping a matter also stops the parts given to other employees.'
    },
    {
      titleZh: '额度用完自动换模型继续',
      titleZhHant: '額度用完自動換模型繼續',
      titleEn: 'Work goes on when an account has no quota left',
      summaryZh:
        '任务、定时任务和流程步骤自动换用其他可用模型。重启后没有做完的工作显示“待恢复”，可直接恢复。',
      summaryZhHant:
        '任務、定時任務和流程步驟自動換用其他可用模型。重新啟動後沒有做完的工作顯示「待恢復」，可直接恢復。',
      summaryEn:
        'Tasks, scheduled tasks and workflow steps change to another available model. Work cut off by a restart is listed and can be resumed.'
    },
    {
      titleZh: '重要修复',
      titleZhHant: '重要修復',
      titleEn: 'Important fixes',
      summaryZh:
        '已停止的工作重启后不再重新开始；Codex 员工的命令都按 Pelago 的规则运行；撤销每次退一个版本。',
      summaryZhHant:
        '已停止的工作重新啟動後不再重新開始；Codex 員工的命令都按 Pelago 的規則執行；撤銷每次退一個版本。',
      summaryEn:
        'Stopped work stays stopped after a restart, all commands of Codex employees follow the rules of Pelago, and undo goes back one version at a time.'
    }
  ]
}
