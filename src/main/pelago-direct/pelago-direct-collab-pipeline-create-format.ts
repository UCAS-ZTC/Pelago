// Employee name resolution and plain-language localized summaries for `pipeline_create`.
import type { Bot } from '../../shared/bot-types'
import type {
  SimpleWorkflowLocale,
  SimpleWorkflowStepSummary
} from '../../shared/ztc-bots/pelago-simple-workflow'
import type { PelagoWorkflowDraft } from '../../shared/ztc-bots/pelago-workflow-plan'

function activeEmployeeNamesText(bots: readonly Bot[], locale: SimpleWorkflowLocale): string {
  const names = bots.filter((b) => !b.paused).map((b) => b.name)
  if (names.length === 0) {
    return locale === 'zh'
      ? '（当前没有可用员工）'
      : locale === 'zh-Hant'
        ? '（目前沒有可用員工）'
        : '(none available)'
  }
  return names.join(locale === 'en' ? ', ' : '、')
}

export function resolveEmployeeByName(
  bots: readonly Bot[],
  rawName: string,
  locale: SimpleWorkflowLocale
): Bot {
  const trimmed = rawName.trim()
  const needle = trimmed.toLowerCase()
  const available = activeEmployeeNamesText(bots, locale)
  if (!needle) {
    throw new Error(
      locale === 'zh'
        ? `员工名字不能为空。可选员工：${available}`
        : locale === 'zh-Hant'
          ? `員工名字不能為空。可選員工：${available}`
          : `Employee name cannot be empty. Available employees: ${available}`
    )
  }
  const matches = bots.filter((b) => b.name.trim().toLowerCase() === needle)
  if (matches.length === 0) {
    throw new Error(
      locale === 'zh'
        ? `找不到名为「${trimmed}」的员工，未保存任何流程。可选员工：${available}`
        : locale === 'zh-Hant'
          ? `找不到名為「${trimmed}」的員工，未儲存任何流程。可選員工：${available}`
          : `No employee named "${trimmed}" was found; nothing was saved. Available employees: ${available}`
    )
  }
  if (matches.length > 1) {
    throw new Error(
      locale === 'zh'
        ? `有 ${matches.length} 位重名员工都叫「${trimmed}」，无法确定指派给谁，未保存任何流程。请先区分重名员工。可选员工：${available}`
        : locale === 'zh-Hant'
          ? `有 ${matches.length} 位重名員工都叫「${trimmed}」，無法確定指派給誰，未儲存任何流程。請先區分重名員工。可選員工：${available}`
          : `Multiple employees (${matches.length}) share the name "${trimmed}", so nothing was saved. Rename duplicate employees first. Available employees: ${available}`
    )
  }
  const bot = matches[0]!
  if (bot.paused) {
    throw new Error(
      locale === 'zh'
        ? `员工「${bot.name}」目前处于暂停状态，不能加入工作流程，未保存任何流程。可选员工：${available}`
        : locale === 'zh-Hant'
          ? `員工「${bot.name}」目前處於暫停狀態，不能加入工作流程，未儲存任何流程。可選員工：${available}`
          : `Employee "${bot.name}" is currently paused and cannot be assigned to a workflow; nothing was saved. Available employees: ${available}`
    )
  }
  return bot
}

function formatStepLine(step: SimpleWorkflowStepSummary, locale: SimpleWorkflowLocale): string {
  const extras: string[] = []
  if (step.reviewerName) {
    const rounds = step.maxRounds ?? 3
    if (locale === 'zh') {
      const tail =
        step.ifStillFailing === 'use_last' ? '用完次数后采用最后一稿' : '仍不合格时停下等老板决定'
      extras.push(`${step.reviewerName}检查，不合格退回重写，最多 ${rounds} 次，${tail}`)
    } else if (locale === 'zh-Hant') {
      const tail =
        step.ifStillFailing === 'use_last' ? '用完次數後採用最後一稿' : '仍不合格時停下等老闆決定'
      extras.push(`${step.reviewerName}檢查，不合格退回重寫，最多 ${rounds} 次，${tail}`)
    } else {
      const tail =
        step.ifStillFailing === 'use_last'
          ? 'keep the last draft if still failing'
          : 'pause for the owner if still failing'
      extras.push(
        `reviewed by ${step.reviewerName}, reworked on failure up to ${rounds} rounds, ${tail}`
      )
    }
  }
  if (step.askOwnerAfter) {
    extras.push(
      locale === 'zh'
        ? '完成后等老板同意再继续'
        : locale === 'zh-Hant'
          ? '完成後等老闆同意再繼續'
          : 'wait for owner approval before continuing'
    )
  }
  if (locale === 'en') {
    return `${step.index}. ${step.employeeName}: ${step.title}${extras.length > 0 ? ` (${extras.join('; ')})` : ''}`
  }
  return `${step.index}. ${step.employeeName}：${step.title}${extras.length > 0 ? `（${extras.join('；')}）` : ''}`
}

/** What the employee reads after handing in a plan: the facts to tell the owner, and what counts as their yes. */
export function formatWorkflowPlanText(args: {
  locale: SimpleWorkflowLocale
  draft: PelagoWorkflowDraft
  steps: readonly SimpleWorkflowStepSummary[]
  /** Replaces a plan that waited already. */
  revises: boolean
  /** Added by Pelago to what the employee assumed. */
  notes: readonly string[]
}): string {
  const { locale, draft, steps, revises, notes } = args
  const { plan, pipelineId, revision } = draft
  const pick = (zh: string, hant: string, en: string): string =>
    locale === 'zh' ? zh : locale === 'zh-Hant' ? hant : en
  const list = (items: readonly string[]): string => items.join(locale === 'en' ? '; ' : '\u3001')
  const when = plan.schedule
    ? `${pick('自动运行', '自動執行', 'Runs by itself')}: ${plan.schedule.cron}${plan.schedule.timezone ? ` (${plan.schedule.timezone})` : ''}`
    : pick('有人启动时才运行', '有人啟動時才執行', 'Runs only when somebody starts it')
  return [
    revises
      ? pick(
          `方案「${draft.name}」已改好（第 ${revision} 版），等老板确认，还没有启用。`,
          `方案「${draft.name}」已改好（第 ${revision} 版），等老闆確認，還沒有啟用。`,
          `The plan "${draft.name}" was changed (revision ${revision}). It waits for the owner and is not switched on.`
        )
      : pick(
          `方案「${draft.name}」已交给老板，等他确认，还没有启用。`,
          `方案「${draft.name}」已交給老闆，等他確認，還沒有啟用。`,
          `The plan "${draft.name}" was handed to the owner. It waits for them and is not switched on.`
        ),
    ...(draft.replacesVersion === null
      ? []
      : [
          pick(
            '正在用的旧版本照常运行，确认后才会换成新版。',
            '正在用的舊版本照常執行，確認後才會換成新版。',
            'The version in use goes on unchanged until then.'
          )
        ]),
    pick('步骤清单：', '步驟清單：', 'Steps:'),
    ...steps.map((step) => formatStepLine(step, locale)),
    when,
    ...(plan.questions.length > 0
      ? [
          `${pick('每次开始前需填写：', '每次開始前需填寫：', 'Filled in before each run: ')}${list(plan.questions)}`
        ]
      : []),
    ...(notes.length > 0
      ? [`${pick('老板还需要知道：', '老闆還需要知道：', 'The owner should also know: ')}${notes.join(' ')}`]
      : []),
    // For the model, not the owner: it names tools and ids.
    `[pipeline_id "${pipelineId}", revision ${revision}] The owner sees the plan as a card in this chat. Now tell them in two or three plain sentences what will happen and when, name what you assumed, and that it waits for their yes. Do not say it is active, and end your turn. When they answer: yes -> pipeline_run with action "confirm_plan"; try it first -> "try_plan"; drop it -> "discard_plan"; changes -> pipeline_create again with this pipeline_id. In a shell the same is \`pelago bot pipeline confirm|try|discard ${pipelineId} --revision ${revision}\`.`
  ].join('\n')
}
