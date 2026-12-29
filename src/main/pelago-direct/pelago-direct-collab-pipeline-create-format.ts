// Employee name resolution and plain-language localized summaries for `pipeline_create`.
import type { Bot } from '../../shared/bot-types'
import type {
  BuiltSimpleWorkflow,
  SimpleWorkflowLocale,
  SimpleWorkflowStepSummary
} from '../../shared/ztc-bots/pelago-simple-workflow'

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

export function formatWorkflowOutcomeText(args: {
  locale: SimpleWorkflowLocale
  built: BuiltSimpleWorkflow
  proposed: boolean
  updated: boolean
  runNowRequested: boolean
  runId?: string
  runError?: string
}): string {
  const { locale, built, proposed, updated, runNowRequested, runId, runError } = args
  const where =
    locale === 'zh'
      ? '自动化 > 工作流程'
      : locale === 'zh-Hant'
        ? '自動化 > 工作流程'
        : 'Automations > Workflows'
  const lines: string[] = []
  if (proposed) {
    lines.push(
      locale === 'zh'
        ? `工作流程「${built.name}」已交给老板批准，不要重复建。`
        : locale === 'zh-Hant'
          ? `工作流程「${built.name}」已交給老闆批准，不要重複建立。`
          : `Workflow "${built.name}" has been sent to the owner for approval. Do not create it again.`
    )
  } else {
    lines.push(
      locale === 'zh'
        ? updated
          ? `已更新工作流程「${built.name}」。`
          : `已创建工作流程「${built.name}」。`
        : locale === 'zh-Hant'
          ? updated
            ? `已更新工作流程「${built.name}」。`
            : `已建立工作流程「${built.name}」。`
          : updated
            ? `Updated workflow "${built.name}".`
            : `Created workflow "${built.name}".`
    )
  }
  lines.push(locale === 'zh' ? '步骤清单：' : locale === 'zh-Hant' ? '步驟清單：' : 'Steps:')
  for (const step of built.stepSummaries) {
    lines.push(formatStepLine(step, locale))
  }
  if (built.questionKeys.length > 0) {
    const joined = built.questionKeys.join(locale === 'en' ? ', ' : '、')
    lines.push(
      locale === 'zh'
        ? `每次开始前需填写：${joined}`
        : locale === 'zh-Hant'
          ? `每次開始前需填寫：${joined}`
          : `Filled in before each run: ${joined}`
    )
  }
  if (built.cardId) {
    lines.push(
      locale === 'zh'
        ? '完成后会把结果放到首页的共享卡片。'
        : locale === 'zh-Hant'
          ? '完成後會把結果放到首頁的共享卡片。'
          : 'The final result will be shown on a shared card on Home.'
    )
  }
  if (built.schedule) {
    lines.push(
      locale === 'zh'
        ? `定时计划：${built.schedule.cron}（本机时区）`
        : locale === 'zh-Hant'
          ? `定時計畫：${built.schedule.cron}（本機時區）`
          : `Schedule: ${built.schedule.cron} (local timezone)`
    )
  }
  lines.push(
    proposed
      ? locale === 'zh'
        ? `老板批准后可在「${where}」查看。`
        : locale === 'zh-Hant'
          ? `老闆批准後可在「${where}」查看。`
          : `Once approved by the owner, it will appear under ${where}.`
      : locale === 'zh'
        ? `查看位置：${where}`
        : locale === 'zh-Hant'
          ? `查看位置：${where}`
          : `Where to find it: ${where}`
  )
  if (!proposed && runId) {
    // For the model, not the owner: it names a tool.
    lines.push(
      `A trial run has started. Now call pipeline_run_status with run_id "${runId}" and wait_seconds 120, then tell the owner what came out. If it is still running after that, say so and where to see it.`
    )
  } else if (!proposed && !runNowRequested) {
    lines.push(`To run it: pipeline_run with pipeline_id "${built.pipelineId}".`)
  } else if (!proposed && runNowRequested && runError) {
    lines.push(
      locale === 'zh'
        ? `流程已保存，但立即试跑未能启动：${runError}`
        : locale === 'zh-Hant'
          ? `流程已儲存，但立即試跑未能啟動：${runError}`
          : `The workflow was saved, but starting the immediate run failed: ${runError}`
    )
  } else if (proposed && runNowRequested) {
    lines.push(
      locale === 'zh'
        ? '批准后即可开始运行。'
        : locale === 'zh-Hant'
          ? '批准後即可開始執行。'
          : 'It can be run once the owner approves it.'
    )
  }
  lines.push(
    locale === 'zh'
      ? '回复老板时请用自然直白的话讲清流程步骤和查看位置，不要出现 JSON 或内部名词。'
      : locale === 'zh-Hant'
        ? '回覆老闆時請用自然直白的話講清流程步驟和查看位置，不要出現 JSON 或內部名詞。'
        : 'Reply to the owner in plain language describing the steps and where to find it, without JSON or internal jargon.'
  )
  return lines.join('\n')
}
