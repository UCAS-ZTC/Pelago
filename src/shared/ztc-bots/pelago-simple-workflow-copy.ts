// Localized built-in prompt copy (Simplified Chinese, Traditional Chinese, English) and types for simple workflows.
import type {
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'

export type SimpleWorkflowLocale = 'en' | 'zh' | 'zh-Hant'

export type SimpleWorkflowReviewInput = {
  employeeBotId: string
  employeeName: string
  criteria: string
  maxRounds?: number
  ifStillFailing?: 'ask_owner' | 'use_last'
}

export type SimpleWorkflowStepInput = {
  employeeBotId: string
  employeeName: string
  task: string
  title?: string
  review?: SimpleWorkflowReviewInput
  askOwnerAfter?: boolean
}

export type SimpleWorkflowBuildInput = {
  pipelineId: string
  name: string
  description?: string | null
  steps: readonly SimpleWorkflowStepInput[]
  questions?: readonly string[]
  showOnHome?: boolean
  schedule?: string | null
  timezone?: string | null
  locale?: SimpleWorkflowLocale
  ownerBotId: string
}

export type SimpleWorkflowStepSummary = {
  index: number
  title: string
  employeeName: string
  reviewerName?: string
  maxRounds?: number
  ifStillFailing?: 'ask_owner' | 'use_last'
  askOwnerAfter: boolean
}

export type BuiltSimpleWorkflow = {
  pipelineId: string
  name: string
  description: string | null
  rootNode: PelagoPipelineSequenceNode
  defaultState: Record<string, unknown>
  schedule: PelagoPipelineSchedule | null
  ownerBotId: string
  cardId: string | null
  questionKeys: string[]
  stepSummaries: SimpleWorkflowStepSummary[]
}

export type WorkflowCopy = {
  defaultStepTitle: (n: number) => string
  ownerInputsHeading: string
  prevResultHeading: string
  /** What a step answers goes to the next one or onto Home as it is. */
  resultOnly: string
  reworkHeading: string
  prevDraftLabel: string
  reviewFeedbackLabel: string
  reviewStepTitle: (stepTitle: string) => string
  reviewLoopTitle: (stepTitle: string) => string
  reviewGateTitle: string
  reviewPromptHeader: string
  reviewWorkLabel: string
  reviewCriteriaLabel: string
  reviewJsonRule: string
  reviewFailFeedback: (reviewId: string) => string
  approvalStepTitle: (stepTitle: string) => string
  approvalGateTitle: (stepTitle: string) => string
  approvalGatePrompt: (workerId: string) => string
  publishHomeTitle: string
  publishHomePrompt: (workerId: string) => string
}

export const SIMPLE_WORKFLOW_COPY: Readonly<Record<SimpleWorkflowLocale, WorkflowCopy>> = {
  zh: {
    defaultStepTitle: (n) => `步骤 ${n}`,
    ownerInputsHeading: '老板填写的内容：',
    prevResultHeading: '上一步的结果：',
    resultOnly:
      '你的回答会原样交给下一步或放到首页，所以只写成果本身。不要写开场白、核对过程、有没有改动文件之类的说明。',
    reworkHeading:
      '如果这是退回修改轮次，请结合上一稿和检查意见重写后直接给出新版结果（第一轮为空则忽略）：',
    prevDraftLabel: '上一稿',
    reviewFeedbackLabel: '检查意见',
    reviewStepTitle: (title) => `检查：${title}`,
    reviewLoopTitle: (title) => `${title}（检查与修改）`,
    reviewGateTitle: '检查是否合格',
    reviewPromptHeader: '请检查下面的工作结果是否符合全部要求。',
    reviewWorkLabel: '待检查的结果：',
    reviewCriteriaLabel: '检查标准：',
    reviewJsonRule:
      '请逐条核对，字数要数清楚。只回答 JSON，不要加多余说明：\n{"passed": true 或 false, "feedback": "合格写简短结论；不合格写清具体哪里不达标及修改建议"}',
    reviewFailFeedback: (reviewId) => `检查未通过：{{steps.${reviewId}.feedback}}`,
    approvalStepTitle: (title) => `等老板同意：${title}`,
    approvalGateTitle: (title) => `确认「${title}」的结果？`,
    approvalGatePrompt: (workerId) => `这一步已完成，请确认是否继续：\n{{steps.${workerId}.summary}}`,
    publishHomeTitle: '展示到首页',
    publishHomePrompt: (workerId) =>
      `下面的结果已通过确认，请原样输出用于首页展示，不要增删内容：\n{{steps.${workerId}.summary}}`
  },
  'zh-Hant': {
    defaultStepTitle: (n) => `步驟 ${n}`,
    ownerInputsHeading: '老闆填寫的內容：',
    prevResultHeading: '上一步的結果：',
    resultOnly:
      '你的回答會原樣交給下一步或放到首頁，所以只寫成果本身。不要寫開場白、核對過程、有沒有改動檔案之類的說明。',
    reworkHeading:
      '如果這是退回修改輪次，請結合上一稿和檢查意見重寫後直接給出新版結果（第一輪為空則忽略）：',
    prevDraftLabel: '上一稿',
    reviewFeedbackLabel: '檢查意見',
    reviewStepTitle: (title) => `檢查：${title}`,
    reviewLoopTitle: (title) => `${title}（檢查與修改）`,
    reviewGateTitle: '檢查是否合格',
    reviewPromptHeader: '請檢查下面的工作結果是否符合全部要求。',
    reviewWorkLabel: '待檢查的結果：',
    reviewCriteriaLabel: '檢查標準：',
    reviewJsonRule:
      '請逐條核對，字數要數清楚。只回答 JSON，不要加多餘說明：\n{"passed": true 或 false, "feedback": "合格寫簡短結論；不合格寫清具體哪裡不達標及修改建議"}',
    reviewFailFeedback: (reviewId) => `檢查未通過：{{steps.${reviewId}.feedback}}`,
    approvalStepTitle: (title) => `等老闆同意：${title}`,
    approvalGateTitle: (title) => `確認「${title}」的結果？`,
    approvalGatePrompt: (workerId) => `這一步已完成，請確認是否繼續：\n{{steps.${workerId}.summary}}`,
    publishHomeTitle: '展示到首頁',
    publishHomePrompt: (workerId) =>
      `下面的結果已通過確認，請原樣輸出用於首頁展示，不要增刪內容：\n{{steps.${workerId}.summary}}`
  },
  en: {
    defaultStepTitle: (n) => `Step ${n}`,
    ownerInputsHeading: 'Owner inputs:',
    prevResultHeading: 'Result from the previous step:',
    resultOnly:
      'Your answer goes to the next step or onto Home exactly as it is, so write the result itself only: no introduction, no account of how you checked it, and nothing about which files you did or did not change.',
    reworkHeading:
      'If this is a revision round, rewrite using your previous draft and the review feedback below (ignore if blank on round 1):',
    prevDraftLabel: 'Previous draft',
    reviewFeedbackLabel: 'Review feedback',
    reviewStepTitle: (title) => `Check: ${title}`,
    reviewLoopTitle: (title) => `${title} (check & revise)`,
    reviewGateTitle: 'Check pass criteria',
    reviewPromptHeader: 'Review the work below against every criterion.',
    reviewWorkLabel: 'Work to check:',
    reviewCriteriaLabel: 'Check criteria:',
    reviewJsonRule:
      'Check every item one by one, and count characters or words carefully. Reply with JSON only, with no extra text:\n{"passed": true or false, "feedback": "Short summary if passed; exact issues and fixes needed if failed"}',
    reviewFailFeedback: (reviewId) => `Check did not pass: {{steps.${reviewId}.feedback}}`,
    approvalStepTitle: (title) => `Wait for owner approval: ${title}`,
    approvalGateTitle: (title) => `Approve "${title}"?`,
    approvalGatePrompt: (workerId) =>
      `This step is ready for your approval before continuing:\n{{steps.${workerId}.summary}}`,
    publishHomeTitle: 'Publish to Home',
    publishHomePrompt: (workerId) =>
      `The approved result is ready below. Output it verbatim for the Home card without adding extra commentary:\n{{steps.${workerId}.summary}}`
  }
}
