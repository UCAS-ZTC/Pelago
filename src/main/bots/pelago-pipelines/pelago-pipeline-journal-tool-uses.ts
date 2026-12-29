// What a step called when its employee runs on another program: read from the rows that program's calls leave in
// the chat. Only for programs whose every call leaves one; for the others nobody can count.
import type { BotAgent } from '../../../shared/bot-types'
import type { AgentJournalToolCallItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import {
  markStepUncounted,
  recordStepToolCall,
  type StepToolCall
} from './pelago-pipeline-tool-record'

/** Claude names a server's tool `mcp__server__tool`, Codex gives both names on the row, and Antigravity calls
 *  every one with the same tool, whose input names them. */
const PROGRAMS_WITH_A_ROW_PER_CALL: ReadonlySet<BotAgent> = new Set<BotAgent>([
  'claude',
  'codex',
  'antigravity'
])

export function canCountToolCalls(agent: BotAgent): boolean {
  return agent === 'pelago-direct' || PROGRAMS_WITH_A_ROW_PER_CALL.has(agent)
}

function namedInInput(input: unknown): { server: string; tool: string } | null {
  return typeof input === 'object' &&
    input !== null &&
    'ServerName' in input &&
    'ToolName' in input &&
    typeof input.ServerName === 'string' &&
    typeof input.ToolName === 'string'
    ? { server: input.ServerName, tool: input.ToolName }
    : null
}

function calledBy(item: AgentJournalToolCallItem): Pick<StepToolCall, 'kind' | 'name' | 'operation'> {
  const named = /^mcp__(.+?)__(.+)$/.exec(item.name)
  const identity = item.mcpIdentity ?? namedInInput(item.input)
  const server = identity?.server ?? named?.[1]
  const tool = identity?.tool ?? named?.[2]
  return server && tool
    ? { kind: 'mcp', name: server, operation: tool }
    : { kind: 'built_in', name: item.name, operation: null }
}

export async function recordToolCallsFromChat(input: {
  runtime: OrcaRuntimeService
  agent: BotAgent
  sessionId: string
  stepExecId: string
  vaultSecrets: readonly string[]
}): Promise<void> {
  const { runtime, agent, sessionId, stepExecId, vaultSecrets } = input
  if (agent === 'pelago-direct') {
    return
  }
  if (!canCountToolCalls(agent)) {
    markStepUncounted(stepExecId)
    return
  }
  try {
    const reads = await (await requireStructuredHost(runtime)).journalReads(sessionId)
    const calls: StepToolCall[] = []
    await reads.visitItems({ kinds: ['tool-call'], outputs: 'preview' }, (_id, _sequence, item) => {
      if (item.kind !== 'tool-call' || item.state === 'running') {
        return
      }
      const error =
        item.state === 'failed'
          ? scrubDirectToolText(item.output?.head ?? 'failed', vaultSecrets).replace(/\s+/g, ' ').trim()
          : undefined
      const called = calledBy(item)
      const answer =
        error === undefined && called.kind === 'mcp'
          ? scrubDirectToolText(item.output?.head ?? '', vaultSecrets)
          : ''
      calls.push({
        ...called,
        ...(error === undefined ? {} : { error }),
        ...(answer ? { answer } : {})
      })
    })
    for (const call of calls) {
      recordStepToolCall(stepExecId, call)
    }
  } catch (error) {
    console.warn('[pelago-pipelines] could not read what a step called', error)
    markStepUncounted(stepExecId)
  }
}
