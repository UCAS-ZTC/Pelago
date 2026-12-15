// Zero-token `/pipeline` IM slash command handler for Feishu & Telegram remote control.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImCommandResult } from './im-bridge-command-router'
import type { ImSlashCommand } from './im-bridge-inbound-types'

const MAX_IM_PIPELINE_ARGS = 20
const MAX_IM_PIPELINE_ARG_VALUE_LEN = 2_000
const MAX_IM_PIPELINE_RESUME_NOTE_LEN = 2_000
const PIPELINE_ARG_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/
const FORBIDDEN_ARG_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
// Reject all C0/C1 Unicode control characters except `\t` and `\n`.
const UNSAFE_ARG_CTRL_RE = /(?!\n|\t)\p{Cc}/u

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

export type ParsedImPipelineRunArgs =
  | { ok: true; pipelineId: string; input: Record<string, string> }
  | { ok: false; error: string }

function scanQuotedValue(
  raw: string,
  start: number,
  quote: '"' | "'"
): { value: string; next: number } | null {
  let out = ''
  let i = start + 1
  while (i < raw.length) {
    const ch = raw[i]!
    if (quote === '"' && ch === '\\' && i + 1 < raw.length) {
      const esc = raw[i + 1]!
      out += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc
      i += 2
      continue
    }
    if (ch === quote) {
      return { value: out, next: i + 1 }
    }
    out += ch
    i += 1
  }
  return null
}

/** Parses `run <pipeline-id> [key=value ...]` supporting single/double-quoted values without regex backtracking. */
export function parseImPipelineRunCommand(rawArgs: string): ParsedImPipelineRunArgs {
  const trimmed = rawArgs.trim()
  const afterRun = trimmed.replace(/^run\b/i, '').trim()
  if (!afterRun) {
    return { ok: false, error: 'Missing pipeline ID.' }
  }
  let idx = 0
  while (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
    idx += 1
  }
  const pipelineId = afterRun.slice(0, idx).trim()
  if (!pipelineId) {
    return { ok: false, error: 'Missing pipeline ID.' }
  }
  const input: Record<string, string> = {}
  let pairCount = 0
  while (idx < afterRun.length) {
    while (idx < afterRun.length && /\s/.test(afterRun[idx]!)) {
      idx += 1
    }
    if (idx >= afterRun.length) {
      break
    }
    const eqIdx = afterRun.indexOf('=', idx)
    if (eqIdx <= idx) {
      return {
        ok: false,
        error: 'Invalid argument syntax. Use `key=value` or `key="quoted value"`.'
      }
    }
    const key = afterRun.slice(idx, eqIdx)
    if (!PIPELINE_ARG_KEY_RE.test(key) || FORBIDDEN_ARG_KEYS.has(key)) {
      return {
        ok: false,
        error: `Invalid input key "${sanitizeImInlineText(key, 32)}".`
      }
    }
    pairCount += 1
    if (pairCount > MAX_IM_PIPELINE_ARGS) {
      return { ok: false, error: `Too many input arguments (max ${MAX_IM_PIPELINE_ARGS}).` }
    }
    idx = eqIdx + 1
    let value = ''
    if (idx < afterRun.length && (afterRun[idx] === '"' || afterRun[idx] === "'")) {
      const scanned = scanQuotedValue(afterRun, idx, afterRun[idx] as '"' | "'")
      if (!scanned) {
        return { ok: false, error: `Unterminated quote in value for "${key}".` }
      }
      value = scanned.value
      idx = scanned.next
      if (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
        return { ok: false, error: `Unexpected characters after closing quote for "${key}".` }
      }
    } else {
      const valStart = idx
      while (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
        idx += 1
      }
      value = afterRun.slice(valStart, idx)
    }
    if (value.length > MAX_IM_PIPELINE_ARG_VALUE_LEN) {
      return {
        ok: false,
        error: `Value for "${key}" exceeds ${MAX_IM_PIPELINE_ARG_VALUE_LEN} characters.`
      }
    }
    if (UNSAFE_ARG_CTRL_RE.test(value)) {
      return { ok: false, error: `Value for "${key}" contains unsupported control characters.` }
    }
    Object.defineProperty(input, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    })
  }
  return { ok: true, pipelineId, input }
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
      const parsed = parseImPipelineRunCommand(cmd.rawArgs || cmd.args.join(' '))
      if (!parsed.ok) {
        return {
          handled: true,
          markdown: true,
          replyText: `${parsed.error}\nUsage: \`/pipeline run <pipeline-id> [key=value key2="quoted value"]\``
        }
      }
      const argCount = Object.keys(parsed.input).length
      const run = await deps.startRun(parsed.pipelineId, parsed.input)
      const argSuffix = argCount > 0 ? ` · ${argCount} input arg(s)` : ''
      return {
        handled: true,
        markdown: true,
        replyText: `Started pipeline **${sanitizeImInlineText(run.pipelineName, 64)}** · Run \`${sanitizeImInlineText(run.runId, 48)}\` (${sanitizeImInlineText(run.status, 24)})${argSuffix}`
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
      const rawNote = cmd.args.slice(2).join(' ').trim()
      const note = rawNote ? rawNote.slice(0, MAX_IM_PIPELINE_RESUME_NOTE_LEN) : undefined
      const run = await deps.resumeRun(arg, note)
      return {
        handled: true,
        replyText: run
          ? `Resumed ${sanitizeImInlineText(run.runId, 48)} (${sanitizeImInlineText(run.status, 24)}).`
          : `Run not found: ${safeArg}`
      }
    }
    if ((sub === 'approve' || sub === 'reject') && arg) {
      if (!deps.decideGate) {
        return {
          handled: true,
          replyText: 'Pipeline gate approval commands are unavailable on this host.'
        }
      }
      const rawNote = cmd.args.slice(2).join(' ').trim()
      const note = rawNote ? rawNote.slice(0, MAX_IM_PIPELINE_RESUME_NOTE_LEN) : undefined
      const decision = sub === 'approve' ? 'approved' : 'rejected'
      const run = await deps.decideGate(arg, decision, note)
      return {
        handled: true,
        replyText: run
          ? `${decision === 'approved' ? 'Approved' : 'Rejected'} ${sanitizeImInlineText(run.runId, 48)} (${sanitizeImInlineText(run.status, 24)}).`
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
      'Usage: `/pipeline list | run <pipeline-id> [key=value ...] | status <run-id> | pause <run-id> | resume <run-id> [note] | approve <run-id> [note] | reject <run-id> [note] | cancel <run-id>`'
  }
}
