import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0201_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.2.1',
  tag: 'v0.2.1',
  titleZh: '直接修改电脑上的文件，审批更少',
  titleZhHant: '直接修改電腦上的檔案，審批更少',
  titleEn: 'Edit Files in Place, Fewer Approvals',
  descriptionZh:
    '支持直接修改和撤销你电脑上的文件，减少审批，修复 PowerPoint 打不开员工所做 PPT 的问题。',
  descriptionZhHant:
    '支援直接修改和撤銷你電腦上的檔案，減少審批，修復 PowerPoint 打不開員工所做 PPT 的問題。',
  descriptionEn:
    'Edit and undo files on your computer, fewer approvals, and a fix for decks that PowerPoint could not open.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.2.1`,
  highlights: [
    {
      titleZh: '直接修改你电脑上的文件',
      titleZhHant: '直接修改你電腦上的檔案',
      titleEn: 'Edit files on your computer in place',
      summaryZh:
        '在消息里给出文件位置即可，支持 Word、Excel、PowerPoint。说“撤销”恢复修改前的原文件。',
      summaryZhHant:
        '在訊息裡給出檔案位置即可，支援 Word、Excel、PowerPoint。說「撤銷」恢復修改前的原檔案。',
      summaryEn:
        'Give the location of a Word, Excel or PowerPoint file in your message. Say "undo" to restore the original.'
    },
    {
      titleZh: '修复 PowerPoint 打不开的问题',
      titleZhHant: '修復 PowerPoint 打不開的問題',
      titleEn: 'PowerPoint files open again',
      summaryZh:
        '员工生成的 PPT 在微软 PowerPoint 中可以正常打开。旧文件让员工任意修改一处即可修复。',
      summaryZhHant:
        '員工產生的 PPT 在微軟 PowerPoint 中可以正常打開。舊檔案讓員工任意修改一處即可修復。',
      summaryEn:
        'Decks made by employees open in Microsoft PowerPoint. Any edit by an employee repairs an older one.'
    },
    {
      titleZh: '审批更少',
      titleZhHant: '審批更少',
      titleEn: 'Fewer approvals',
      summaryZh:
        '查资料、看文件、计算、整理自己的文件不再询问。发送、付款、密码、永久删除仍每次询问。',
      summaryZhHant:
        '查資料、看檔案、計算、整理自己的檔案不再詢問。傳送、付款、密碼、永久刪除仍每次詢問。',
      summaryEn:
        'Looking things up, reading files, calculating and tidying own files no longer ask. Sending, paying, passwords and permanent deletion always do.'
    },
    {
      titleZh: '多人任务更可靠',
      titleZhHant: '多人任務更可靠',
      titleEn: 'More reliable team tasks',
      summaryZh:
        '文件随任务转交，退回或重启后能正常收尾。任务中断后自动继续，不再限制步数。',
      summaryZhHant:
        '檔案隨任務轉交，退回或重新啟動後能正常收尾。任務中斷後自動繼續，不再限制步數。',
      summaryEn:
        'Files travel with the task, and it finishes properly after rework or a restart. Interrupted work resumes, with no step limit.'
    },
    {
      titleZh: '公司工具和三种程序统一',
      titleZhHant: '公司工具和三種程式統一',
      titleEn: 'Shared tools, same behavior everywhere',
      summaryZh:
        '服务器、接口、工具配置添加一次，所有员工可用。Pelago 自带程序、Antigravity、Codex 的功能和审批规则一致。',
      summaryZhHant:
        '伺服器、介面、工具設定新增一次，所有員工可用。Pelago 自帶程式、Antigravity、Codex 的功能和審批規則一致。',
      summaryEn:
        'Add a server, web service or tool once for all employees. Pelago, Antigravity and Codex share the same functions and approval rules.'
    }
  ]
}
