// The answers to the owner's `/commands` in Feishu and Telegram, in the app's language.
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoPipelineRun } from '../../shared/ztc-bots/pelago-pipeline-contract'

type RunStatus = PelagoPipelineRun['status']

export type ImReplyWords = {
  unknownCommand: (name: string) => string
  status: (employees: number, tasks: number, approvals: number) => string
  noEmployees: string
  employeeState: Record<'paused' | 'working' | 'idle', string>
  someUnreadable: string
  nothingToApprove: string
  approvalsTitle: string
  fromCompany: (count: number) => string
  fromChats: (count: number) => string
  fromOtherTools: (count: number) => string
  cardsSent: (count: number) => string
  toUsage: string
  employeeNotFound: (name: string) => string
  talkingTo: (name: string) => string
  nobodyToStop: string
  notWorking: (name: string) => string
  stopFailed: (name: string, reason: string) => string
  stopped: (name: string) => string
  currentModel: (name: string, model: string) => string
  badModel: (spec: string) => string
  needsProvider: (name: string) => string
  noProvider: (id: string) => string
  providerOff: (name: string) => string
  noModelYet: string
  switched: (name: string, model: string) => string
  workflowsMissing: string
  noWorkflows: string
  workflows: string
  recentRuns: string
  on: string
  off: string
  timed: string
  more: (count: number) => string
  runUsage: string
  started: (name: string, run: string) => string
  runNotFound: (id: string) => string
  runState: string
  runCost: string
  runError: string
  pausing: (run: string) => string
  resumed: (run: string) => string
  approved: (run: string) => string
  rejected: (run: string) => string
  canceled: (run: string) => string
  workflowFailed: (reason: string) => string
  workflowUsage: string
  runStatus: Record<RunStatus, string>
}

const WORKFLOW_COMMANDS =
  '`/pipeline list | run <id> [key=value ...] | status <run> | pause <run> | resume <run> [note] | approve <run> [note] | reject <run> [note] | cancel <run>`'

const REPLY_WORDS: Record<PelagoDigestLocale, ImReplyWords> = {
  en: {
    unknownCommand: (name) => `Unknown command \`/${name}\`. Send \`/help\` for supported commands.`,
    status: (employees, tasks, approvals) =>
      `**Pelago Status** · ${employees} employees · ${tasks} tasks under way · ${approvals} pending approvals`,
    noEmployees: 'No employees yet. Hire one in Pelago on your computer.',
    employeeState: { paused: 'paused', working: 'working', idle: 'free' },
    someUnreadable: '(Some records could not be read just now.)',
    nothingToApprove: 'Nothing waits for your approval.',
    approvalsTitle: '**Pending Approvals**',
    fromCompany: (count) => `**From your employees (${count})**`,
    fromChats: (count) => `**From running chats (${count})**`,
    fromOtherTools: (count) => `**From other tools (${count})**`,
    cardsSent: (count) => `Sent ${count} approval card(s) below.`,
    toUsage: 'Usage: /to <employee-name-or-$chief>',
    employeeNotFound: (name) => `Employee not found: ${name}`,
    talkingTo: (name) => `You are now talking to **${name}**.`,
    nobodyToStop: 'No matching employee found to stop.',
    notWorking: (name) => `${name} is not working on anything now.`,
    stopFailed: (name, reason) => `Could not stop ${name}: ${reason}`,
    stopped: (name) => `Stopped ${name}.`,
    currentModel: (name, model) => `**${name}** current model: \`${model}\``,
    badModel: (spec) =>
      `Invalid model "${spec}". Examples: claude, codex, pelago-direct, deepseek/deepseek-chat`,
    needsProvider: (name) =>
      `For **${name}**, give \`<provider>/<model>\` (e.g. \`deepseek/deepseek-chat\`) or an agent name (e.g. \`claude\`).`,
    noProvider: (id) =>
      `Model Routing Center has no provider \`${id}\`. Add it in Pelago on your computer first.`,
    providerOff: (name) => `Provider \`${name}\` in Model Routing Center is turned off.`,
    noModelYet: 'No AI model is connected yet. Add one in Model Routing Center on your computer first.',
    switched: (name, model) => `Switched **${name}** to \`${model}\`.`,
    workflowsMissing: 'Workflows are not available on this computer.',
    noWorkflows: 'No workflows yet.',
    workflows: '**Workflows**:',
    recentRuns: '**Recent runs**:',
    on: 'on',
    off: 'off',
    timed: 'on a schedule',
    more: (count) => `(+${count} more)`,
    runUsage: 'Usage: `/pipeline run <id> [key=value key2="quoted value"]`',
    started: (name, run) => `Started workflow **${name}** · \`${run}\``,
    runNotFound: (id) => `Run not found: ${id}`,
    runState: 'Status',
    runCost: 'Cost',
    runError: 'Reason',
    pausing: (run) => `${run} pauses after its current step.`,
    resumed: (run) => `Resumed ${run}.`,
    approved: (run) => `Approved ${run}.`,
    rejected: (run) => `Rejected ${run}.`,
    canceled: (run) => `Canceled ${run}.`,
    workflowFailed: (reason) => `This did not work: ${reason}`,
    workflowUsage: `Usage: ${WORKFLOW_COMMANDS}`,
    runStatus: {
      submitted: 'waiting to start',
      working: 'running',
      'input-required': 'waiting for you',
      completed: 'finished',
      failed: 'did not finish',
      canceled: 'canceled'
    }
  },
  zh: {
    unknownCommand: (name) => `没有 \`/${name}\` 这个指令。发送 \`/help\` 查看可用的指令。`,
    status: (employees, tasks, approvals) =>
      `**Pelago 现状** · ${employees} 名员工 · ${tasks} 项任务进行中 · ${approvals} 项等你审批`,
    noEmployees: '还没有员工。请先在电脑上的 Pelago 里招聘。',
    employeeState: { paused: '已暂停', working: '正在做事', idle: '空闲' },
    someUnreadable: '（有些记录暂时读不到。）',
    nothingToApprove: '没有等你审批的事项。',
    approvalsTitle: '**等你审批**',
    fromCompany: (count) => `**员工的申请（${count}）**`,
    fromChats: (count) => `**正在进行的对话（${count}）**`,
    fromOtherTools: (count) => `**其他工具的申请（${count}）**`,
    cardsSent: (count) => `已在下面发送 ${count} 张审批卡片。`,
    toUsage: '用法：/to <员工名字，或 $chief>',
    employeeNotFound: (name) => `没有找到员工：${name}`,
    talkingTo: (name) => `现在由 **${name}** 回复你。`,
    nobodyToStop: '没有找到要停下的员工。',
    notWorking: (name) => `${name} 现在没有在做事。`,
    stopFailed: (name, reason) => `没能让 ${name} 停下：${reason}`,
    stopped: (name) => `已让 ${name} 停下。`,
    currentModel: (name, model) => `**${name}** 正在使用的模型：\`${model}\``,
    badModel: (spec) =>
      `看不懂模型“${spec}”。例如：claude、codex、pelago-direct、deepseek/deepseek-chat`,
    needsProvider: (name) =>
      `请为 **${name}** 写明 \`<供应商>/<模型>\`（如 \`deepseek/deepseek-chat\`），或其他 AI 工具的名字（如 \`claude\`）。`,
    noProvider: (id) => `模型路由中心里没有供应商 \`${id}\`。请先在电脑上的 Pelago 里添加。`,
    providerOff: (name) => `模型路由中心里的供应商 \`${name}\` 已关闭。`,
    noModelYet: '还没有接入 AI 模型。请先在电脑上打开模型路由中心添加。',
    switched: (name, model) => `已把 **${name}** 换成 \`${model}\`。`,
    workflowsMissing: '这台电脑上不能使用工作流程。',
    noWorkflows: '还没有工作流程。',
    workflows: '**工作流程**：',
    recentRuns: '**最近的运行**：',
    on: '已开启',
    off: '已关闭',
    timed: '定时运行',
    more: (count) => `（另有 ${count} 条）`,
    runUsage: '用法：`/pipeline run <编号> [名称=内容 名称2="带空格的内容"]`',
    started: (name, run) => `已启动工作流程 **${name}** · \`${run}\``,
    runNotFound: (id) => `没有找到这次运行：${id}`,
    runState: '状态',
    runCost: '花费',
    runError: '原因',
    pausing: (run) => `${run} 做完当前步骤后会暂停。`,
    resumed: (run) => `已继续 ${run}。`,
    approved: (run) => `已批准 ${run}。`,
    rejected: (run) => `已驳回 ${run}。`,
    canceled: (run) => `已取消 ${run}。`,
    workflowFailed: (reason) => `没有成功：${reason}`,
    workflowUsage: `用法：${WORKFLOW_COMMANDS}`,
    runStatus: {
      submitted: '等待开始',
      working: '运行中',
      'input-required': '等你决定',
      completed: '已完成',
      failed: '没有完成',
      canceled: '已取消'
    }
  },
  'zh-Hant': {
    unknownCommand: (name) => `沒有 \`/${name}\` 這個指令。傳送 \`/help\` 檢視可用的指令。`,
    status: (employees, tasks, approvals) =>
      `**Pelago 現況** · ${employees} 名員工 · ${tasks} 項任務進行中 · ${approvals} 項等你審批`,
    noEmployees: '還沒有員工。請先在電腦上的 Pelago 裡招聘。',
    employeeState: { paused: '已暫停', working: '正在做事', idle: '空閒' },
    someUnreadable: '（有些記錄暫時讀不到。）',
    nothingToApprove: '沒有等你審批的事項。',
    approvalsTitle: '**等你審批**',
    fromCompany: (count) => `**員工的申請（${count}）**`,
    fromChats: (count) => `**正在進行的對話（${count}）**`,
    fromOtherTools: (count) => `**其他工具的申請（${count}）**`,
    cardsSent: (count) => `已在下面傳送 ${count} 張審批卡片。`,
    toUsage: '用法：/to <員工名字，或 $chief>',
    employeeNotFound: (name) => `沒有找到員工：${name}`,
    talkingTo: (name) => `現在由 **${name}** 回覆你。`,
    nobodyToStop: '沒有找到要停下的員工。',
    notWorking: (name) => `${name} 現在沒有在做事。`,
    stopFailed: (name, reason) => `沒能讓 ${name} 停下：${reason}`,
    stopped: (name) => `已讓 ${name} 停下。`,
    currentModel: (name, model) => `**${name}** 正在使用的模型：\`${model}\``,
    badModel: (spec) =>
      `看不懂模型「${spec}」。例如：claude、codex、pelago-direct、deepseek/deepseek-chat`,
    needsProvider: (name) =>
      `請為 **${name}** 寫明 \`<供應商>/<模型>\`（如 \`deepseek/deepseek-chat\`），或其他 AI 工具的名字（如 \`claude\`）。`,
    noProvider: (id) => `模型路由中心裡沒有供應商 \`${id}\`。請先在電腦上的 Pelago 裡新增。`,
    providerOff: (name) => `模型路由中心裡的供應商 \`${name}\` 已關閉。`,
    noModelYet: '還沒有接入 AI 模型。請先在電腦上開啟模型路由中心新增。',
    switched: (name, model) => `已把 **${name}** 換成 \`${model}\`。`,
    workflowsMissing: '這台電腦上不能使用工作流程。',
    noWorkflows: '還沒有工作流程。',
    workflows: '**工作流程**：',
    recentRuns: '**最近的執行**：',
    on: '已開啟',
    off: '已關閉',
    timed: '定時執行',
    more: (count) => `（另有 ${count} 條）`,
    runUsage: '用法：`/pipeline run <編號> [名稱=內容 名稱2="帶空格的內容"]`',
    started: (name, run) => `已啟動工作流程 **${name}** · \`${run}\``,
    runNotFound: (id) => `沒有找到這次執行：${id}`,
    runState: '狀態',
    runCost: '花費',
    runError: '原因',
    pausing: (run) => `${run} 做完目前步驟後會暫停。`,
    resumed: (run) => `已繼續 ${run}。`,
    approved: (run) => `已批准 ${run}。`,
    rejected: (run) => `已駁回 ${run}。`,
    canceled: (run) => `已取消 ${run}。`,
    workflowFailed: (reason) => `沒有成功：${reason}`,
    workflowUsage: `用法：${WORKFLOW_COMMANDS}`,
    runStatus: {
      submitted: '等待開始',
      working: '執行中',
      'input-required': '等你決定',
      completed: '已完成',
      failed: '沒有完成',
      canceled: '已取消'
    }
  }
}

export function imReplyWords(locale: PelagoDigestLocale = 'en'): ImReplyWords {
  return REPLY_WORDS[locale]
}
