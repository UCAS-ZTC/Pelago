// The words of the messages Pelago sends to the owner's chat app by itself, in the app's language.
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'

const IM_PROBLEM_EVENTS = [
  'automation.failed',
  'delegation.failed',
  'delegation.escalated',
  'delegation.stalled',
  'bot.turn.failed',
  'pipeline.run.failed',
  'pipeline.gate.failed'
] as const
type ImProblemEvent = (typeof IM_PROBLEM_EVENTS)[number]

/** The event's type when the owner should hear of it at once. */
export function imProblemEvent(type: string): ImProblemEvent | null {
  return IM_PROBLEM_EVENTS.find((problem) => problem === type) ?? null
}

type PushWords = {
  /** `{name}` is the task, the workflow or the employee. */
  problems: Record<ImProblemEvent, string>
  workflowWaits: string
  workflowDone: string
  taskReported: string
  tasksDone: string
  scheduledDone: string
  reason: string
  result: string
  cost: string
  question: string
  commands: string
  noReason: string
  finished: string
  feedback: string
  someWorkflow: string
  someTask: string
  someEmployee: string
}

const PUSH_WORDS: Record<PelagoDigestLocale, PushWords> = {
  en: {
    problems: {
      'automation.failed': 'Scheduled task did not finish · {name}',
      'delegation.failed': 'Task did not finish · {name}',
      'delegation.escalated': 'Task needs a manager · {name}',
      'delegation.stalled': 'No progress for a while · {name}',
      'bot.turn.failed': '{name} could not answer',
      'pipeline.run.failed': 'Workflow did not finish · {name}',
      'pipeline.gate.failed': 'Workflow check not passed · {name}'
    },
    workflowWaits: 'Workflow waits for your decision · {name}',
    workflowDone: 'Workflow finished · {name}',
    taskReported: 'Task reported back · {name}',
    tasksDone: 'All tasks of this batch are done',
    scheduledDone: 'Scheduled task finished · {name}',
    reason: 'Reason',
    result: 'Result',
    cost: 'Cost',
    question: 'To decide',
    commands: 'Reply with',
    noReason: 'No reason was given.',
    finished: 'Finished.',
    feedback: 'what to change',
    someWorkflow: 'Workflow',
    someTask: 'Task',
    someEmployee: 'An employee'
  },
  zh: {
    problems: {
      'automation.failed': '定时任务没有完成 · {name}',
      'delegation.failed': '任务没有完成 · {name}',
      'delegation.escalated': '任务需要主管帮忙 · {name}',
      'delegation.stalled': '任务有一段时间没有进展 · {name}',
      'bot.turn.failed': '{name}没能回复',
      'pipeline.run.failed': '工作流程没有完成 · {name}',
      'pipeline.gate.failed': '工作流程的检查没有通过 · {name}'
    },
    workflowWaits: '工作流程在等你决定 · {name}',
    workflowDone: '工作流程已完成 · {name}',
    taskReported: '任务已汇报 · {name}',
    tasksDone: '这批任务全部完成了',
    scheduledDone: '定时任务已完成 · {name}',
    reason: '原因',
    result: '结果',
    cost: '花费',
    question: '需要你决定',
    commands: '可以回复',
    noReason: '没有说明原因。',
    finished: '已完成。',
    feedback: '修改意见',
    someWorkflow: '工作流程',
    someTask: '任务',
    someEmployee: '一名员工'
  },
  'zh-Hant': {
    problems: {
      'automation.failed': '定時任務沒有完成 · {name}',
      'delegation.failed': '任務沒有完成 · {name}',
      'delegation.escalated': '任務需要主管幫忙 · {name}',
      'delegation.stalled': '任務有一段時間沒有進展 · {name}',
      'bot.turn.failed': '{name}沒能回覆',
      'pipeline.run.failed': '工作流程沒有完成 · {name}',
      'pipeline.gate.failed': '工作流程的檢查沒有通過 · {name}'
    },
    workflowWaits: '工作流程在等你決定 · {name}',
    workflowDone: '工作流程已完成 · {name}',
    taskReported: '任務已回報 · {name}',
    tasksDone: '這批任務全部完成了',
    scheduledDone: '定時任務已完成 · {name}',
    reason: '原因',
    result: '結果',
    cost: '花費',
    question: '需要你決定',
    commands: '可以回覆',
    noReason: '沒有說明原因。',
    finished: '已完成。',
    feedback: '修改意見',
    someWorkflow: '工作流程',
    someTask: '任務',
    someEmployee: '一名員工'
  }
}

export function imPushWords(locale: PelagoDigestLocale): PushWords {
  return PUSH_WORDS[locale]
}

export function named(heading: string, name: string): string {
  return heading.replace('{name}', () => name)
}
