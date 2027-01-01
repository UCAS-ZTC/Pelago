// The words of the daily and weekly briefing in each language, shared by the card, the chat-app text and the
// draft for the Chief of Staff, so that one thing has one name everywhere.

export type PelagoDigestLabels = {
  dailyTitle: string
  weeklyTitle: string
  dailyWindow: string
  weeklyWindow: string
  dailyNumbers: string
  weeklyNumbers: string
  countsOnly: string
  summaryBy: (author: string | null) => string
  nothingHappened: string
  partlyUnread: string
  onlyLatest: (limit: number) => string
  decisions: string
  decisionsWaiting: string
  decisionsNone: string
  done: string
  notDone: (count: number) => string
  underWay: string
  stuck: (count: number) => string
  problems: string
  problemsListed: string
  problemsNone: string
  employees: string
  employeesPaused: (count: number) => string
  employeesAll: string
  employeesNone: string
  cost: string
  costAbout: (usd: string) => string
  costSmall: string
  costNoSubscription: string
  problemsTitle: string
  colProblem: string
  colAbout: string
  colTime: string
  times: (what: string, count: number) => string
  failures: Readonly<Record<string, string>>
  otherFailure: string
  ruleStopped: string
  line: (label: string, value: string, note?: string) => string
  chiefPromptLead: string
  dateLocale: string
}

const EN: PelagoDigestLabels = {
  dailyTitle: 'Daily briefing',
  weeklyTitle: 'Weekly briefing',
  dailyWindow: 'Last 24 hours',
  weeklyWindow: 'Last 7 days',
  dailyNumbers: 'The last 24 hours in numbers',
  weeklyNumbers: 'The last 7 days in numbers',
  countsOnly: 'Counts only',
  summaryBy: (author) => `Summary by ${author ?? 'AI'}`,
  nothingHappened:
    'Nothing happened in this period. Try a ready-made workflow, or give your Chief of Staff something to do.',
  partlyUnread: 'Some records could not be read just now, so this briefing may be incomplete.',
  onlyLatest: (limit) =>
    `A lot happened in this period. Problems were looked for in the latest ${limit} records only.`,
  decisions: 'Waiting for you',
  decisionsWaiting: 'Needs your decision',
  decisionsNone: 'Nothing to decide',
  done: 'Tasks done',
  notDone: (count) => `${count} more did not succeed`,
  underWay: 'Tasks under way',
  stuck: (count) => `${count} without progress for too long`,
  problems: 'Things that went wrong',
  problemsListed: 'Listed below',
  problemsNone: 'No problems found',
  employees: 'Employees',
  employeesPaused: (count) => `${count} paused`,
  employeesAll: 'All available',
  employeesNone: 'Hire your first one',
  cost: 'Cost',
  costAbout: (usd) => `About ${usd}`,
  costSmall: 'Under $0.01',
  costNoSubscription: 'Without subscription accounts',
  problemsTitle: 'What went wrong lately',
  colProblem: 'What happened',
  colAbout: 'Employee or task',
  colTime: 'When',
  times: (what, count) => `${what} (${count} times)`,
  failures: {
    'automation.failed': 'Scheduled task failed',
    'automation.missed': 'Scheduled task did not run',
    'bot.turn.failed': 'Employee reply failed',
    'worker.failed': 'Background task failed',
    'delegation.failed': 'Task failed',
    'delegation.stalled': 'Task without progress for too long',
    'delegation.escalated': 'Task needs a manager',
    'delegation.rejected': 'Task sent back to be redone',
    'pipeline.run.failed': 'Workflow failed',
    'local.pr.checks_finished': 'Pull request checks did not pass'
  },
  otherFailure: 'Something failed',
  ruleStopped: 'Event rule stopped after repeated failures',
  line: (label, value, note) => `- **${label}**: ${value}${note ? ` (${note})` : ''}`,
  chiefPromptLead: 'Please read this briefing and tell me what to do next:',
  dateLocale: 'en-US'
}

const ZH: PelagoDigestLabels = {
  dailyTitle: '每日简报',
  weeklyTitle: '每周简报',
  dailyWindow: '近 24 小时',
  weeklyWindow: '近 7 天',
  dailyNumbers: '近 24 小时的数字',
  weeklyNumbers: '近 7 天的数字',
  countsOnly: '只统计数字',
  summaryBy: (author) => `由 ${author ?? 'AI'} 总结`,
  nothingHappened:
    '这段时间还没有活动。可以先试一个现成的工作流程，或给总裁助理安排一件事。',
  partlyUnread: '有些记录暂时读不到，这份简报可能不完整。',
  onlyLatest: (limit) => `这段时间发生的事很多，只在最近 ${limit} 条记录里查找了问题。`,
  decisions: '等你决定',
  decisionsWaiting: '需要你处理',
  decisionsNone: '没有要决定的事',
  done: '完成的任务',
  notDone: (count) => `另有 ${count} 个没做成`,
  underWay: '正在做的任务',
  stuck: (count) => `${count} 个太久没有进展`,
  problems: '出了问题的事',
  problemsListed: '见下面的列表',
  problemsNone: '没有发现问题',
  employees: '员工',
  employeesPaused: (count) => `${count} 名已暂停`,
  employeesAll: '都可以工作',
  employeesNone: '先招聘一名员工',
  cost: '花费',
  costAbout: (usd) => `大约 ${usd}`,
  costSmall: '不到 $0.01',
  costNoSubscription: '不含订阅账号',
  problemsTitle: '最近出的问题',
  colProblem: '出了什么问题',
  colAbout: '员工或任务',
  colTime: '时间',
  times: (what, count) => `${what}（${count} 次）`,
  failures: {
    'automation.failed': '定时任务失败',
    'automation.missed': '定时任务没有执行',
    'bot.turn.failed': '员工回复失败',
    'worker.failed': '后台任务失败',
    'delegation.failed': '任务失败',
    'delegation.stalled': '任务太久没有进展',
    'delegation.escalated': '任务需要主管帮忙',
    'delegation.rejected': '任务被退回重做',
    'pipeline.run.failed': '工作流程运行失败',
    'local.pr.checks_finished': '代码合并请求的检查没有通过'
  },
  otherFailure: '有一件事失败了',
  ruleStopped: '事件联动规则连续失败，已自动停用',
  line: (label, value, note) => `- **${label}**：${value}${note ? `（${note}）` : ''}`,
  chiefPromptLead: '请看看这份简报，告诉我接下来该做什么：',
  dateLocale: 'zh-CN'
}

const ZH_HANT: PelagoDigestLabels = {
  dailyTitle: '每日簡報',
  weeklyTitle: '每週簡報',
  dailyWindow: '近 24 小時',
  weeklyWindow: '近 7 天',
  dailyNumbers: '近 24 小時的數字',
  weeklyNumbers: '近 7 天的數字',
  countsOnly: '只統計數字',
  summaryBy: (author) => `由 ${author ?? 'AI'} 總結`,
  nothingHappened:
    '這段時間還沒有活動。可以先試一個現成的工作流程，或給總裁助理安排一件事。',
  partlyUnread: '有些紀錄暫時讀不到，這份簡報可能不完整。',
  onlyLatest: (limit) => `這段時間發生的事很多，只在最近 ${limit} 筆紀錄裡查找了問題。`,
  decisions: '等你決定',
  decisionsWaiting: '需要你處理',
  decisionsNone: '沒有要決定的事',
  done: '完成的任務',
  notDone: (count) => `另有 ${count} 個沒做成`,
  underWay: '正在做的任務',
  stuck: (count) => `${count} 個太久沒有進展`,
  problems: '出了問題的事',
  problemsListed: '見下面的列表',
  problemsNone: '沒有發現問題',
  employees: '員工',
  employeesPaused: (count) => `${count} 名已暫停`,
  employeesAll: '都可以工作',
  employeesNone: '先招聘一名員工',
  cost: '花費',
  costAbout: (usd) => `大約 ${usd}`,
  costSmall: '不到 $0.01',
  costNoSubscription: '不含訂閱帳號',
  problemsTitle: '最近出的問題',
  colProblem: '出了什麼問題',
  colAbout: '員工或任務',
  colTime: '時間',
  times: (what, count) => `${what}（${count} 次）`,
  failures: {
    'automation.failed': '定時任務失敗',
    'automation.missed': '定時任務沒有執行',
    'bot.turn.failed': '員工回覆失敗',
    'worker.failed': '背景任務失敗',
    'delegation.failed': '任務失敗',
    'delegation.stalled': '任務太久沒有進展',
    'delegation.escalated': '任務需要主管幫忙',
    'delegation.rejected': '任務被退回重做',
    'pipeline.run.failed': '工作流程執行失敗',
    'local.pr.checks_finished': '程式碼合併請求的檢查沒有通過'
  },
  otherFailure: '有一件事失敗了',
  ruleStopped: '事件聯動規則連續失敗，已自動停用',
  line: (label, value, note) => `- **${label}**：${value}${note ? `（${note}）` : ''}`,
  chiefPromptLead: '請看看這份簡報，告訴我接下來該做什麼：',
  dateLocale: 'zh-TW'
}

export const DEFAULT_PELAGO_DIGEST_LABELS = EN

const LABELS = { en: EN, zh: ZH, 'zh-Hant': ZH_HANT } as const

export function pelagoDigestLabels(locale: keyof typeof LABELS): PelagoDigestLabels {
  return LABELS[locale]
}

/** In the time zone of the computer that writes the briefing, which is the reader's in the desktop app. */
export function formatDigestTime(ms: number, labels: Pick<PelagoDigestLabels, 'dateLocale'>): string {
  return new Date(ms)
    .toLocaleString(labels.dateLocale, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })
    .replace(/\u202f/g, ' ')
}
