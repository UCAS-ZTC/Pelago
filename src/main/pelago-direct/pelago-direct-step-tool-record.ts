// Counts what a workflow step's employee called, where the call is really made. Calls outside a workflow step
// are not looked at.
import { basename, dirname } from 'node:path'
import {
  recordStepToolCall,
  stepOfSession,
  type StepToolCall
} from '../bots/pelago-pipelines/pelago-pipeline-tool-record'
import { commandReadings } from './pelago-direct-command-words'
import { ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { directFileToolPath } from './pelago-direct-file-write-tools'
import { parseDirectToolArgsJson } from './pelago-direct-journal-input'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type {
  DirectToolDispatchContext,
  DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import { PTC_TOOL_NAME } from './ptc/pelago-direct-ptc-types'

/** They only open or bundle other calls, which are counted themselves. */
const NOT_A_CALL: ReadonlySet<string> = new Set([ENABLE_TOOLS_TOOL_NAME, PTC_TOOL_NAME])
/** Moving about, printing and Pelago's own commands are not using a program of the owner. */
const SHELL_WORDS: ReadonlySet<string> = new Set([
  'pelago', 'orca', 'orca-dev',
  'cd', 'echo', 'pwd', 'ls', 'dir', 'cat', 'type', 'printf', 'set', 'export', 'true', 'false', 'sleep',
  'start-sleep', 'write-output', 'write-host', 'get-content', 'get-childitem', 'set-location'
])
const MAX_ERROR_CHARS = 160

function programsOf(command: string): string[] {
  const started = commandReadings(command.trim()).flatMap(({ commands }) =>
    commands.map(({ program }) => program)
  )
  return [...new Set(started.filter((program) => program && !SHELL_WORDS.has(program)))]
}

function callsOf(
  call: PendingDirectToolCall,
  ctx: Pick<DirectToolDispatchContext, 'mcpToolMeta'>
): Pick<StepToolCall, 'kind' | 'name' | 'operation'>[] {
  const mcp = ctx.mcpToolMeta?.get(call.name)
  if (mcp) {
    return [{ kind: 'mcp', name: mcp.serverName, operation: mcp.rawToolName }]
  }
  const parsed = parseDirectToolArgsJson(call.argsJson)
  const args = parsed.ok ? parsed.value : {}
  if (call.name === 'run_shell' && typeof args.command === 'string') {
    const programs = programsOf(args.command)
    if (programs.length > 0) {
      return programs.map((name) => ({ kind: 'program', name, operation: null }))
    }
  }
  const path = call.name === 'read_file' ? directFileToolPath(call.name, args) : ''
  if (path && basename(path.replaceAll('\\', '/')) === 'SKILL.md') {
    return [{ kind: 'skill', name: basename(dirname(path.replaceAll('\\', '/'))), operation: null }]
  }
  return [{ kind: 'built_in', name: call.name, operation: null }]
}

/** The words of an answer without the fence around text from outside. */
function plainWords(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*[<>]{3,}|untrusted/i.test(line))
    .join(' ')
    .replace(/\[(?:Orca|Pelago): [^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function shortError(text: string): string {
  return plainWords(text).slice(0, MAX_ERROR_CHARS) || 'failed'
}

export async function countingStepToolCall(
  call: PendingDirectToolCall,
  ctx: DirectToolDispatchContext,
  run: () => Promise<DirectToolDispatchOutcome>
): Promise<DirectToolDispatchOutcome> {
  const step = stepOfSession(ctx.sessionId)
  if (!step || NOT_A_CALL.has(call.name)) {
    return run()
  }
  const at = Date.now()
  const outcome = await run()
  const error =
    outcome.kind === 'interrupted'
      ? 'interrupted'
      : outcome.part.kind === 'tool_result' && outcome.part.isError
        ? shortError(outcome.part.text)
        : undefined
  const answer =
    error === undefined && outcome.kind !== 'interrupted' && outcome.part.kind === 'tool_result'
      ? plainWords(outcome.part.text)
      : ''
  for (const called of callsOf(call, ctx)) {
    recordStepToolCall(
      step.stepExecId,
      {
        ...called,
        ...(error === undefined ? {} : { error }),
        ...(called.kind === 'mcp' && answer ? { answer } : {})
      },
      at
    )
  }
  return outcome
}
