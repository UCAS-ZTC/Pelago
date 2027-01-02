// Verified trilingual (en / zh / zh-Hant) copy table for host-side delegation live progress.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { fillOverviewCopy, formatOverviewDuration } from './pelago-company-overview-copy'

export type DelegationProgressCopy = {
  waitingAnswerEmployee: string
  waitingAnswerOwner: string
  waitingApprovalManager: string
  waitingApprovalOwner: string
  waitingSubordinate: string
  toResume: string
  toResumeBelow: string
  withAge: string
  toolWriteFile: string
  toolWriteGeneric: string
  toolReadFile: string
  toolReadGeneric: string
  toolReadRecord: string
  toolSearchFiles: string
  toolListFiles: string
  toolShell: string
  toolWebSearch: string
  toolWebRead: string
  toolBrowser: string
  toolDocWriteFile: string
  toolDocWrite: string
  toolDocEditFile: string
  toolDocEdit: string
  toolDocReadFile: string
  toolDocRead: string
  toolSpreadsheet: string
  toolSlides: string
  toolDispatch: string
  toolReport: string
  toolAsk: string
  toolAnswer: string
  toolCheckProgress: string
  toolOverview: string
  toolCheckup: string
  toolVerifyFacts: string
  toolCard: string
  toolWorkflow: string
  toolEmail: string
  toolSendFile: string
  toolServer: string
  toolNotes: string
  toolHelper: string
  toolNamed: string
  statusSubmitted: string
  statusAccepted: string
  statusCanceled: string
  statusFailed: string
  statusEscalated: string
  statusStalled: string
  statusWorking: string
}

const PROGRESS_COPY_EN: DelegationProgressCopy = {
  waitingAnswerEmployee: 'Waiting for {{name}} to answer: {{question}}',
  waitingAnswerOwner: 'Waiting for your answer: {{question}}',
  waitingApprovalManager: 'Waiting for {{name}} to approve',
  waitingApprovalOwner: 'Waiting for your approval',
  waitingSubordinate: 'Waiting on {{names}}',
  toResume: 'Cut off when Pelago closed; goes on when the owner resumes it',
  toResumeBelow: 'Work of {{name}} was cut off when Pelago closed; goes on when the owner resumes it',
  withAge: '{{note}} ({{age}} ago)',
  toolWriteFile: 'Editing {{file}}',
  toolWriteGeneric: 'Editing files',
  toolReadFile: 'Reading {{file}}',
  toolReadGeneric: 'Inspecting files',
  toolReadRecord: 'Looking in the chat record',
  toolSearchFiles: 'Searching files',
  toolListFiles: 'Checking folder contents',
  toolShell: 'Running commands or checks',
  toolWebSearch: 'Searching the web',
  toolWebRead: 'Reading web sources',
  toolBrowser: 'Checking a webpage',
  toolDocWriteFile: 'Creating Word document {{file}}',
  toolDocWrite: 'Creating a Word document',
  toolDocEditFile: 'Editing Word document {{file}}',
  toolDocEdit: 'Editing a Word document',
  toolDocReadFile: 'Reading document {{file}}',
  toolDocRead: 'Reading a document',
  toolSpreadsheet: 'Updating a spreadsheet',
  toolSlides: 'Creating slides',
  toolDispatch: 'Handing out a subtask',
  toolReport: 'Submitting a report',
  toolAsk: 'Asking a question',
  toolAnswer: 'Answering a question',
  toolCheckProgress: 'Checking task progress',
  toolOverview: 'Checking company overview',
  toolCheckup: 'Running company pre-work check-up',
  toolVerifyFacts: 'Verifying facts and sources',
  toolCard: 'Updating a briefing card',
  toolWorkflow: 'Working on a workflow',
  toolEmail: 'Drafting an email',
  toolSendFile: 'Sending a file',
  toolServer: 'Working on a server',
  toolNotes: 'Updating notes',
  toolHelper: 'Coordinating a helper',
  toolNamed: 'Using {{tool}}',
  statusSubmitted: 'Reported, waiting for review',
  statusAccepted: 'Completed and accepted',
  statusCanceled: 'Canceled',
  statusFailed: 'Stopped with an error',
  statusEscalated: 'Asked manager for help',
  statusStalled: 'No recent progress',
  statusWorking: 'Working on task'
}

const PROGRESS_COPY_ZH: DelegationProgressCopy = {
  waitingAnswerEmployee: '等{{name}}回答：{{question}}',
  waitingAnswerOwner: '等你回答：{{question}}',
  waitingApprovalManager: '等{{name}}审批',
  waitingApprovalOwner: '等你审批',
  waitingSubordinate: '等{{names}}完成',
  toResume: 'Pelago 关闭时中断，恢复后继续',
  toResumeBelow: '{{name}}的工作在 Pelago 关闭时中断，恢复后继续',
  withAge: '{{note}}（{{age}}前）',
  toolWriteFile: '正在改写 {{file}}',
  toolWriteGeneric: '正在修改文件',
  toolReadFile: '正在查看 {{file}}',
  toolReadGeneric: '正在查阅文件',
  toolReadRecord: '正在查阅聊天记录',
  toolSearchFiles: '正在查找文件',
  toolListFiles: '正在查看目录文件',
  toolShell: '正在运行命令或检查',
  toolWebSearch: '正在网上搜资料',
  toolWebRead: '正在查网页资料',
  toolBrowser: '正在查看网页',
  toolDocWriteFile: '正在建 Word 文件 {{file}}',
  toolDocWrite: '正在建 Word 文件',
  toolDocEditFile: '正在改 Word 文件 {{file}}',
  toolDocEdit: '正在改 Word 文件',
  toolDocReadFile: '正在读文档 {{file}}',
  toolDocRead: '正在读文档',
  toolSpreadsheet: '正在编辑表格',
  toolSlides: '正在制作幻灯片',
  toolDispatch: '正在分配任务',
  toolReport: '正在提交汇报',
  toolAsk: '正在向任务分配人提问',
  toolAnswer: '正在回复问题',
  toolCheckProgress: '正在查看任务进展',
  toolOverview: '正在查看公司概览',
  toolCheckup: '正在做开工前体检',
  toolVerifyFacts: '正在核对事实和数据',
  toolCard: '正在更新简报卡',
  toolWorkflow: '正在处理工作流',
  toolEmail: '正在起草邮件',
  toolSendFile: '正在发送文件',
  toolServer: '正在操作服务器',
  toolNotes: '正在整理记录',
  toolHelper: '正在协调助手处理',
  toolNamed: '正在用 {{tool}}',
  statusSubmitted: '已汇报，待你验收',
  statusAccepted: '已完成并验收',
  statusCanceled: '已取消',
  statusFailed: '执行失败',
  statusEscalated: '已请上级协助',
  statusStalled: '长时间无进展',
  statusWorking: '正在处理任务'
}

const PROGRESS_COPY_ZH_HANT: DelegationProgressCopy = {
  waitingAnswerEmployee: '等{{name}}回答：{{question}}',
  waitingAnswerOwner: '等你回答：{{question}}',
  waitingApprovalManager: '等{{name}}審批',
  waitingApprovalOwner: '等你審批',
  waitingSubordinate: '等{{names}}完成',
  toResume: 'Pelago 關閉時中斷，恢復後繼續',
  toResumeBelow: '{{name}}的工作在 Pelago 關閉時中斷，恢復後繼續',
  withAge: '{{note}}（{{age}}前）',
  toolWriteFile: '正在改寫 {{file}}',
  toolWriteGeneric: '正在修改檔案',
  toolReadFile: '正在查看 {{file}}',
  toolReadGeneric: '正在查閱檔案',
  toolReadRecord: '正在查閱聊天記錄',
  toolSearchFiles: '正在搜尋檔案',
  toolListFiles: '正在查看目錄檔案',
  toolShell: '正在執行命令或檢查',
  toolWebSearch: '正在上網查資料',
  toolWebRead: '正在查網頁資料',
  toolBrowser: '正在查看網頁',
  toolDocWriteFile: '正在建立 Word 檔案 {{file}}',
  toolDocWrite: '正在建立 Word 檔案',
  toolDocEditFile: '正在編輯 Word 檔案 {{file}}',
  toolDocEdit: '正在編輯 Word 檔案',
  toolDocReadFile: '正在閱讀文件 {{file}}',
  toolDocRead: '正在閱讀文件',
  toolSpreadsheet: '正在編輯試算表',
  toolSlides: '正在製作簡報',
  toolDispatch: '正在分配任務',
  toolReport: '正在提交回報',
  toolAsk: '正在向任務分配人提問',
  toolAnswer: '正在回覆問題',
  toolCheckProgress: '正在查看任務進展',
  toolOverview: '正在查看公司概覽',
  toolCheckup: '正在做開工前體檢',
  toolVerifyFacts: '正在核對事實和資料',
  toolCard: '正在更新簡報卡',
  toolWorkflow: '正在處理工作流',
  toolEmail: '正在起草郵件',
  toolSendFile: '正在傳送檔案',
  toolServer: '正在操作伺服器',
  toolNotes: '正在整理紀錄',
  toolHelper: '正在協調助手處理',
  toolNamed: '正在使用 {{tool}}',
  statusSubmitted: '已回報，待你驗收',
  statusAccepted: '已完成並驗收',
  statusCanceled: '已取消',
  statusFailed: '執行失敗',
  statusEscalated: '已請上級協助',
  statusStalled: '長時間無進展',
  statusWorking: '正在處理任務'
}

export const DELEGATION_PROGRESS_COPY: Readonly<
  Record<PelagoDigestLocale, DelegationProgressCopy>
> = {
  en: PROGRESS_COPY_EN,
  zh: PROGRESS_COPY_ZH,
  'zh-Hant': PROGRESS_COPY_ZH_HANT
}

/** Appends a localized age suffix (e.g. "1 hour ago" / "1 小时前") when a progress observation is >= 5 minutes old. */
export function formatProgressNoteWithAge(
  note: string,
  updatedAt: number,
  now: number,
  locale: PelagoDigestLocale
): string {
  const ageMs = Math.max(0, now - updatedAt)
  if (ageMs < 5 * 60_000) {
    return note
  }
  const age = formatOverviewDuration(ageMs, locale, { minimumOneMinute: true })
  return fillOverviewCopy(DELEGATION_PROGRESS_COPY[locale].withAge, { note, age })
}
