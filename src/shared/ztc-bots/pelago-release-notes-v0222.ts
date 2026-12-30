import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0222_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.2.22',
  tag: 'v0.2.22',
  titleZh: '审批按事项，定时任务说明结果',
  titleZhHant: '審批按事項，定時任務說明結果',
  titleEn: 'Approvals by Matter, Scheduled Tasks with Results',
  descriptionZh:
    '减少审批，定时任务可设上限、多个时间点和试跑，可一键停下全部自动化，并修复一处身份确认漏洞。',
  descriptionZhHant:
    '減少審批，定時任務可設上限、多個時間點和試跑，可一鍵停下全部自動化，並修復一處身分確認漏洞。',
  descriptionEn:
    'Fewer approvals, limits, several times and trials for scheduled tasks, one switch for all automation, and a fix for a gap in identity checks.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.2.22`,
  highlights: [
    {
      titleZh: '审批按事项，不按命令',
      titleZhHant: '審批按事項，不按命令',
      titleEn: 'Approvals are about matters, not commands',
      summaryZh:
        '只有跳过规定步骤、使用权限之外的工具才问。你在对话里已经说明的事直接办。',
      summaryZhHant:
        '只有跳過規定步驟、使用權限之外的工具才問。你在對話裡已經說明的事直接辦。',
      summaryEn:
        'You are asked only when an employee skips a required step or needs a tool outside its permissions. What you already said in the chat is simply done.'
    },
    {
      titleZh: '定时任务说明结果',
      titleZhHant: '定時任務說明結果',
      titleEn: 'Scheduled tasks report a result',
      summaryZh:
        '办成了、没活可干、需要你处理，一眼看清。可设费用和时长上限，可设多个时间点，启用前可先试跑。',
      summaryZhHant:
        '辦成了、沒活可幹、需要你處理，一眼看清。可設費用和時長上限，可設多個時間點，啟用前可先試跑。',
      summaryEn:
        'Done, nothing to do, or needs you. Limits on cost and time, several times of day in one task, and a trial run before it goes live.'
    },
    {
      titleZh: '一键停下全部自动化',
      titleZhHant: '一鍵停下全部自動化',
      titleEn: 'One switch stops all automation',
      summaryZh:
        '所有自动运行的记录集中在一页。停下期间的事件和提醒会保留，恢复时由你决定补做还是放弃。',
      summaryZhHant:
        '所有自動執行的記錄集中在一頁。停下期間的事件和提醒會保留，恢復時由你決定補做還是放棄。',
      summaryEn:
        'Every automatic run is listed on one page. Events and reminders are kept while stopped, and you decide what happens to them when you resume.'
    },
    {
      titleZh: '员工有疑问先问派活的人',
      titleZhHant: '員工有疑問先問派活的人',
      titleEn: 'Employees ask whoever handed out the work',
      summaryZh:
        '得到回答后接着做，不会中断任务。任务卡显示当前在做什么、在等谁。',
      summaryZhHant:
        '得到回答後接著做，不會中斷任務。任務卡顯示目前在做什麼、在等誰。',
      summaryEn:
        'They carry on once they have the answer. The task card shows what is being done and who is being waited for.'
    },
    {
      titleZh: '公司设置由幕僚长修改',
      titleZhHant: '公司設定由幕僚長修改',
      titleEn: 'The chief of staff changes company settings',
      summaryZh:
        '在对话里说一声即可，其他员工不能修改。命令行里没有员工身份的命令只能查看。',
      summaryZhHant:
        '在對話裡說一聲即可，其他員工不能修改。命令列裡沒有員工身分的命令只能查看。',
      summaryEn:
        'Just ask in the chat. Other employees cannot, and commands without an employee identity can only look.'
    }
  ]
}
