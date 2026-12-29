// Localized built-in prompt copy (Simplified Chinese, Traditional Chinese, English) and types for simple workflows.
import type {
  PelagoWorkflowOwnTool,
  PelagoWorkflowPlan,
  PelagoWorkflowTool
} from './pelago-workflow-plan'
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
  /** Tools of the owner the one who checks calls themself. */
  ownTools?: readonly PelagoWorkflowOwnTool[]
}

export type SimpleWorkflowStepInput = {
  employeeBotId: string
  employeeName: string
  task: string
  title?: string
  /** How it is to be done, in the owner's words where they gave any. */
  how?: string
  /** Left out: the employee decides. `['none']`: it only writes or judges text that is there. */
  tools?: readonly PelagoWorkflowTool[]
  /** Tools the owner added themselves, already checked against what is installed for this employee. */
  ownTools?: readonly PelagoWorkflowOwnTool[]
  cautions?: readonly string[]
  /** Whether this employee can answer in one plain model call; not every program they run on can. */
  plainCall?: boolean
  review?: SimpleWorkflowReviewInput
  askOwnerAfter?: boolean
}

export type SimpleWorkflowBuildInput = {
  pipelineId: string
  name: string
  description?: string | null
  goal?: string
  /** Hold for every step. */
  cautions?: readonly string[]
  /** What the owner did not say and the employee decided. */
  assumptions?: readonly string[]
  steps: readonly SimpleWorkflowStepInput[]
  questions?: readonly string[]
  showOnHome?: boolean
  /** For the plan only: a short report after each run in the chat it was made in. Default true. */
  reportInChat?: boolean
  schedule?: string | null
  timezone?: string | null
  locale?: SimpleWorkflowLocale
  ownerBotId: string
  /** For the plan only: the limit the definition is saved with. */
  maxTotalCostUsd?: number | null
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
  plan: PelagoWorkflowPlan
}

export type WorkflowCopy = {
  defaultStepTitle: (n: number) => string
  ownerInputsHeading: string
  goalHeading: string
  howHeading: string
  toolsHeading: string
  toolNames: Readonly<Record<Exclude<PelagoWorkflowTool, 'none'>, string>>
  ownToolLine: (tool: PelagoWorkflowOwnTool) => string
  mustUseLine: (names: string) => string
  cautionsHeading: string
  prevResultHeading: string
  /** What a step answers goes to the next one or onto Home as it is. */
  resultOnly: string
  /** The same for a step that may make files, which the next employee has to find. */
  resultWithFiles: string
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
    goalHeading: '整个流程要达到的目标：',
    howHeading: '做法：',
    toolsHeading: '要用到的工具：',
    toolNames: {
      web: '上网搜索、读网页',
      browser: '在浏览器里操作网页',
      files: '读写文件',
      documents: '制作或读取 Word、Excel、PPT、PDF 文件',
      programs: '运行程序或命令'
    },
    ownToolLine: ({ name, operations, purpose }) =>
      `${name}${operations.length > 0 ? `（${operations.map((entry) => entry.name).join('、')}）` : ''}：${purpose}`,
    mustUseLine: (names) => `必须真的调用这些工具来完成，不能凭印象写：${names}`,
    cautionsHeading: '注意事项：',
    prevResultHeading: '上一步的结果：',
    resultOnly:
      '你的回答会原样交给下一步或放到首页，所以只写成果本身。不要写开场白、核对过程、有没有改动文件之类的说明。',
    resultWithFiles:
      '你的回答会原样交给下一步或放到首页，所以只写成果本身，不要写开场白和核对过程。如果做了文件，请存到共享交付文件夹，并写出文件名和完整路径，好让下一位同事打开；没做文件就不用提。',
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
    goalHeading: '整個流程要達到的目標：',
    howHeading: '做法：',
    toolsHeading: '要用到的工具：',
    toolNames: {
      web: '上網搜尋、讀網頁',
      browser: '在瀏覽器裡操作網頁',
      files: '讀寫檔案',
      documents: '製作或讀取 Word、Excel、PPT、PDF 檔案',
      programs: '執行程式或命令'
    },
    ownToolLine: ({ name, operations, purpose }) =>
      `${name}${operations.length > 0 ? `（${operations.map((entry) => entry.name).join('、')}）` : ''}：${purpose}`,
    mustUseLine: (names) => `必須真的呼叫這些工具來完成，不能憑印象寫：${names}`,
    cautionsHeading: '注意事項：',
    prevResultHeading: '上一步的結果：',
    resultOnly:
      '你的回答會原樣交給下一步或放到首頁，所以只寫成果本身。不要寫開場白、核對過程、有沒有改動檔案之類的說明。',
    resultWithFiles:
      '你的回答會原樣交給下一步或放到首頁，所以只寫成果本身，不要寫開場白和核對過程。如果做了檔案，請存到共享交付資料夾，並寫出檔名和完整路徑，好讓下一位同事打開；沒做檔案就不用提。',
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
    goalHeading: 'What the whole workflow is for:',
    howHeading: 'How to do it:',
    toolsHeading: 'Tools to use:',
    toolNames: {
      web: 'search the web and read pages',
      browser: 'work with pages in a browser',
      files: 'read and write files',
      documents: 'make or read Word, Excel, PowerPoint or PDF files',
      programs: 'run programs or commands'
    },
    ownToolLine: ({ name, operations, purpose }) =>
      `${name}${operations.length > 0 ? ` (${operations.map((entry) => entry.name).join(', ')})` : ''}: ${purpose}`,
    mustUseLine: (names) => `Really call these tools for it, never write from memory: ${names}`,
    cautionsHeading: 'What to mind:',
    prevResultHeading: 'Result from the previous step:',
    resultOnly:
      'Your answer goes to the next step or onto Home exactly as it is, so write the result itself only: no introduction, no account of how you checked it, and nothing about which files you did or did not change.',
    resultWithFiles:
      'Your answer goes to the next step or onto Home exactly as it is, so write the result itself only: no introduction and no account of how you checked it. If you made a file, save it in your Shared Deliverable Workspace and give its name and full path, so that the next colleague can open it; otherwise do not mention files.',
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
