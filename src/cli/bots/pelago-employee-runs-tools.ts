// CLI handlers for `pelago bot runs` and `pelago bot emergency-stop`.
import type { UnifiedRunsPageResponse } from '../../shared/automations/unified-run-history'
import { getBooleanFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  flagCsvList as listed,
  flagText as text,
  flagWhole as whole,
  invalidEmployeeToolArg as invalid,
  requiredFlagText as required,
  runEmployeeToolCli as run
} from './pelago-employee-tool-cli-helpers'

export const PELAGO_EMPLOYEE_RUNS_TOOL_HANDLERS: Record<string, CommandHandler> = {
  'bot runs': async (context) => {
    const { flags } = context
    const kinds = listed(text(flags, 'kind'))
    const outcomes = listed(text(flags, 'outcome'))
    const botId = text(flags, 'bot')
    const timeRange = text(flags, 'range')
    const query = text(flags, 'query')
    const limit = whole(flags, 'limit')
    const cursor = text(flags, 'cursor')
    const hasEmployeeEnv = Boolean(
      process.env.ORCA_BOT_TOOLS_TOKEN?.trim() || process.env.ORCA_AGENT_SESSION_ID?.trim()
    )
    if (hasEmployeeEnv) {
      await run(context, 'run_history', {
        ...(kinds ? { kinds } : {}),
        ...(botId ? { bot_id: botId } : {}),
        ...(outcomes ? { outcomes } : {}),
        ...(timeRange ? { time_range: timeRange } : {}),
        ...(query ? { query } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(cursor ? { cursor } : {})
      })
      return
    }
    const response = await context.client.call<UnifiedRunsPageResponse>('automation.unifiedRuns.list', {
      ...(kinds ? { kinds } : {}),
      ...(botId ? { botId } : {}),
      ...(outcomes ? { outcomes } : {}),
      ...(timeRange ? { timeRange } : {}),
      ...(query ? { query } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor ? { cursor } : {})
    })
    const page = response.result
    if (context.json) {
      process.stdout.write(`${JSON.stringify(page, null, 2)}\n`)
      return
    }
    if (page.formattedText) {
      process.stdout.write(`${page.formattedText}\n`)
      return
    }
    const s = page.todaySummary
    process.stdout.write(
      `Today: ${s.total} runs | Done ${s.done} | Needs your action ${s.needsOwner} | Failed ${s.failed} | In progress ${s.running}\n`
    )
    if (page.sourceErrors.length > 0) {
      process.stdout.write(
        `Warning: Could not read some sources: ${page.sourceErrors.map((e) => `${e.source} (${e.message})`).join('; ')}\n`
      )
    }
    if (page.items.length === 0) {
      process.stdout.write(
        page.sourceErrors.length > 0
          ? 'No readable runs in this view (some sources failed to load).\n'
          : 'No runs match the current filters.\n'
      )
      return
    }
    for (const item of page.items) {
      const when = new Date(item.occurredAt).toISOString().replace('T', ' ').slice(0, 16)
      const cost = item.cost.status === 'known' ? `$${item.cost.usd.toFixed(2)}` : 'Unknown'
      const files =
        item.deliverables.length > 0
          ? ` | Files: ${item.deliverables.map((d) => d.name).join(', ')}`
          : ''
      process.stdout.write(
        `- [${item.kind}] ${item.title} | ${item.botName ?? '-'} | ${when} | ${item.outcome} | Cost: ${cost}${files}\n`
      )
    }
    if (page.nextCursor) {
      process.stdout.write(`Next cursor: ${page.nextCursor}\n`)
    }
  },

  'bot emergency-stop': async (context) => {
    const { flags } = context
    const action = required(flags, 'action')
    if (action !== 'status' && action !== 'stop' && action !== 'resume') {
      throw invalid('--action must be status, stop, or resume.')
    }
    const held = text(flags, 'held')
    if (held !== undefined && held !== 'sequential' && held !== 'discard') {
      throw invalid('--held must be sequential or discard.')
    }
    await run(context, 'automation_emergency_stop', {
      action,
      ...(getBooleanFlag(flags, 'keep-running') ? { stop_running: false } : {}),
      ...(held ? { resume_held_mode: held } : {}),
      ...(text(flags, 'reason') ? { reason: text(flags, 'reason') } : {})
    })
  }
}
