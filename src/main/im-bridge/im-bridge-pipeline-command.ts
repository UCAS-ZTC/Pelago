// Zero-token `/pipeline` IM slash command handler for Feishu & Telegram remote control.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImCommandResult } from './im-bridge-command-router'
import type { ImSlashCommand } from './im-bridge-inbound-types'

export type ImPipelineCommandDeps = {
  listPipelines: () => Promise<readonly PelagoPipelineDefinition[]>
  listRuns: (limit?: number) => Promise<readonly PelagoPipelineRun[]>
  getRun: (runId: string) => Promise<PelagoPipelineRun | null>
  startRun: (pipelineId: string) => Promise<PelagoPipelineRun>
  pauseRun: (runId: string) => Promise<PelagoPipelineRun | null>
  resumeRun: (runId: string, note?: string) => Promise<PelagoPipelineRun | null>
  cancelRun: (runId: string) => Promise<PelagoPipelineRun | null>
}

export async function handleImPipelineCommand(
  deps: ImPipelineCommandDeps | undefined,
  cmd: ImSlashCommand
): Promise<ImCommandResult> {
  if (!deps) {
    return { handled: true, replyText: 'SOP Pipelines are unavailable on this host.' }
  }
  const sub = (cmd.args[0] ?? 'list').toLowerCase()
  const arg = cmd.args[1]?.trim() ?? ''
  const safeArg = sanitizeImInlineText(arg, 48)

  try {
    if (sub === 'list') {
      const [pipes, runs] = await Promise.all([deps.listPipelines(), deps.listRuns(5)])
      if (pipes.length === 0) {
        return { handled: true, replyText: 'No SOP pipelines configured yet.' }
      }
      const cappedPipes = pipes.slice(0, 20)
      const pipeLines = cappedPipes.map(
        (p) =>
          `- \`${sanitizeImInlineText(p.pipelineId, 48)}\` **${sanitizeImInlineText(p.name, 64)}** (${p.enabled ? 'on' : 'off'}${p.schedule?.enabled ? ` · ⏰ ${sanitizeImInlineText(p.schedule.cron, 32)}` : ''})`
      )
      if (pipes.length > cappedPipes.length) {
        pipeLines.push(`- … (+${pipes.length - cappedPipes.length} more)`)
      }
      const runLines =
        runs.length > 0
          ? [
              '',
              '**Recent Runs**:',
              ...runs.map(
                (r) =>
                  `- \`${sanitizeImInlineText(r.runId, 48)}\` [${sanitizeImInlineText(r.status, 24)}] ${sanitizeImInlineText(r.pipelineName, 48)} ($${r.totalCostUsd.toFixed(4)})`
              )
            ]
          : []
      return {
        handled: true,
        markdown: true,
        replyText: ['**SOP Pipelines**:', ...pipeLines, ...runLines].join('\n')
      }
    }

    if (sub === 'run' && arg) {
      const run = await deps.startRun(arg)
      return {
        handled: true,
        markdown: true,
        replyText: `Started pipeline **${sanitizeImInlineText(run.pipelineName, 64)}** · Run \`${sanitizeImInlineText(run.runId, 48)}\` (${sanitizeImInlineText(run.status, 24)})`
      }
    }

    if (sub === 'status' && arg) {
      const run = await deps.getRun(arg)
      if (!run) {
        return { handled: true, replyText: `Pipeline run not found: ${safeArg}` }
      }
      return {
        handled: true,
        markdown: true,
        replyText: `**${sanitizeImInlineText(run.pipelineName, 64)}** (\`${sanitizeImInlineText(run.runId, 48)}\`)\n- Status: \`${sanitizeImInlineText(run.status, 24)}\`${run.pausedReason ? ` (${sanitizeImInlineText(run.pausedReason, 32)})` : ''}\n- Cost: $${run.totalCostUsd.toFixed(4)}${run.errorMessage ? `\n- Error: ${sanitizeImInlineText(run.errorMessage, 240)}` : ''}`
      }
    }

    if (sub === 'pause' && arg) {
      const run = await deps.pauseRun(arg)
      return {
        handled: true,
        replyText: run
          ? `Pause requested for ${sanitizeImInlineText(run.runId, 48)} (${sanitizeImInlineText(run.status, 24)}).`
          : `Run not found: ${safeArg}`
      }
    }
    if (sub === 'resume' && arg) {
      const note = cmd.args.slice(2).join(' ').trim() || undefined
      const run = await deps.resumeRun(arg, note)
      return {
        handled: true,
        replyText: run
          ? `Resumed ${sanitizeImInlineText(run.runId, 48)} (${sanitizeImInlineText(run.status, 24)}).`
          : `Run not found: ${safeArg}`
      }
    }
    if (sub === 'cancel' && arg) {
      const run = await deps.cancelRun(arg)
      return {
        handled: true,
        replyText: run
          ? `Canceled ${sanitizeImInlineText(run.runId, 48)}.`
          : `Run not found: ${safeArg}`
      }
    }
  } catch (err) {
    const msg = sanitizeImInlineText(err instanceof Error ? err.message : String(err), 200)
    return { handled: true, replyText: `Pipeline command failed: ${msg}` }
  }

  return {
    handled: true,
    markdown: true,
    replyText:
      'Usage: `/pipeline list | run <pipeline-id> | status <run-id> | pause <run-id> | resume <run-id> [note] | cancel <run-id>`'
  }
}
