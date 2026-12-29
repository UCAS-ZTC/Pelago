// Zero-token `/pipeline` IM slash command handler for Feishu & Telegram remote control.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import {
  MAX_PIPELINE_SLASH_NOTE_LEN,
  parsePipelineRunArgs,
  type ParsedPipelineRunArgs
} from '../../shared/ztc-bots/pelago-pipeline-slash-parser'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImCommandResult } from './im-bridge-command-router'
import type { ImSlashCommand } from './im-bridge-inbound-types'
import { imReplyWords, type ImReplyWords } from './im-bridge-reply-words'

const MAX_IM_PIPELINE_RESUME_NOTE_LEN = MAX_PIPELINE_SLASH_NOTE_LEN

export type ImPipelineCommandDeps = {
  listPipelines: () => Promise<readonly PelagoPipelineDefinition[]>
  listRuns: (limit?: number) => Promise<readonly PelagoPipelineRun[]>
  getRun: (runId: string) => Promise<PelagoPipelineRun | null>
  startRun: (pipelineId: string, input?: Record<string, unknown>) => Promise<PelagoPipelineRun>
  pauseRun: (runId: string) => Promise<PelagoPipelineRun | null>
  resumeRun: (runId: string, note?: string) => Promise<PelagoPipelineRun | null>
  decideGate?: (
    runId: string,
    decision: 'approved' | 'rejected',
    note?: string
  ) => Promise<PelagoPipelineRun | null>
  cancelRun: (runId: string) => Promise<PelagoPipelineRun | null>
}

export type ParsedImPipelineRunArgs = ParsedPipelineRunArgs

/** Parses `run <pipeline-id> [key=value ...]` supporting single/double-quoted values without regex backtracking. */
export function parseImPipelineRunCommand(rawArgs: string): ParsedImPipelineRunArgs {
  return parsePipelineRunArgs(rawArgs)
}

export async function handleImPipelineCommand(
  deps: ImPipelineCommandDeps | undefined,
  cmd: ImSlashCommand,
  words: ImReplyWords = imReplyWords()
): Promise<ImCommandResult> {
  if (!deps) {
    return { handled: true, replyText: words.workflowsMissing }
  }
  const sub = (cmd.args[0] ?? 'list').toLowerCase()
  const arg = cmd.args[1]?.trim() ?? ''
  const safeArg = sanitizeImInlineText(arg, 48)

  try {
    if (sub === 'list') {
      const [pipes, runs] = await Promise.all([deps.listPipelines(), deps.listRuns(5)])
      if (pipes.length === 0) {
        return { handled: true, replyText: words.noWorkflows }
      }
      const cappedPipes = pipes.slice(0, 20)
      const pipeLines = cappedPipes.map(
        (p) =>
          `- \`${sanitizeImInlineText(p.pipelineId, 48)}\` **${sanitizeImInlineText(p.name, 64)}** (${p.enabled ? words.on : words.off}${p.schedule?.enabled ? ` · ${words.timed}` : ''})`
      )
      if (pipes.length > cappedPipes.length) {
        pipeLines.push(`- … ${words.more(pipes.length - cappedPipes.length)}`)
      }
      const runLines =
        runs.length > 0
          ? [
              '',
              words.recentRuns,
              ...runs.map(
                (r) =>
                  `- ${sanitizeImInlineText(r.pipelineName, 48)} · ${words.runStatus[r.status]} · $${r.totalCostUsd.toFixed(4)} · \`${sanitizeImInlineText(r.runId, 48)}\``
              )
            ]
          : []
      return {
        handled: true,
        markdown: true,
        replyText: [words.workflows, ...pipeLines, ...runLines].join('\n')
      }
    }

    if (sub === 'run' && arg) {
      const parsed = parseImPipelineRunCommand(cmd.rawArgs || cmd.args.join(' '))
      if (!parsed.ok) {
        return {
          handled: true,
          markdown: true,
          replyText: words.runUsage
        }
      }
      const run = await deps.startRun(parsed.pipelineId, parsed.input)
      return {
        handled: true,
        markdown: true,
        replyText: words.started(
          sanitizeImInlineText(run.pipelineName, 64),
          sanitizeImInlineText(run.runId, 48)
        )
      }
    }

    if (sub === 'status' && arg) {
      const run = await deps.getRun(arg)
      if (!run) {
        return { handled: true, replyText: words.runNotFound(safeArg) }
      }
      return {
        handled: true,
        markdown: true,
        replyText: [
          `**${sanitizeImInlineText(run.pipelineName, 64)}** (\`${sanitizeImInlineText(run.runId, 48)}\`)`,
          `- ${words.runState}: ${words.runStatus[run.status]}`,
          `- ${words.runCost}: $${run.totalCostUsd.toFixed(4)}`,
          ...(run.errorMessage
            ? [`- ${words.runError}: ${sanitizeImInlineText(run.errorMessage, 240)}`]
            : [])
        ].join('\n')
      }
    }

    if (sub === 'pause' && arg) {
      const run = await deps.pauseRun(arg)
      return {
        handled: true,
        replyText: run
          ? words.pausing(sanitizeImInlineText(run.runId, 48))
          : words.runNotFound(safeArg)
      }
    }
    if (sub === 'resume' && arg) {
      const rawNote = cmd.args.slice(2).join(' ').trim()
      const note = rawNote ? rawNote.slice(0, MAX_IM_PIPELINE_RESUME_NOTE_LEN) : undefined
      const run = await deps.resumeRun(arg, note)
      return {
        handled: true,
        replyText: run
          ? words.resumed(sanitizeImInlineText(run.runId, 48))
          : words.runNotFound(safeArg)
      }
    }
    if ((sub === 'approve' || sub === 'reject') && arg) {
      if (!deps.decideGate) {
        return {
          handled: true,
          replyText: words.workflowsMissing
        }
      }
      const rawNote = cmd.args.slice(2).join(' ').trim()
      const note = rawNote ? rawNote.slice(0, MAX_IM_PIPELINE_RESUME_NOTE_LEN) : undefined
      const decision = sub === 'approve' ? 'approved' : 'rejected'
      const run = await deps.decideGate(arg, decision, note)
      return {
        handled: true,
        replyText: run
          ? words[decision](sanitizeImInlineText(run.runId, 48))
          : words.runNotFound(safeArg)
      }
    }
    if (sub === 'cancel' && arg) {
      const run = await deps.cancelRun(arg)
      return {
        handled: true,
        replyText: run
          ? words.canceled(sanitizeImInlineText(run.runId, 48))
          : words.runNotFound(safeArg)
      }
    }
  } catch (err) {
    const msg = sanitizeImInlineText(err instanceof Error ? err.message : String(err), 200)
    return { handled: true, replyText: words.workflowFailed(msg) }
  }

  return {
    handled: true,
    markdown: true,
    replyText: words.workflowUsage
  }
}
