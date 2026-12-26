import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { PLUGIN_HOOK_SPECS } from '../../../shared/plugins/events/plugin-hook-payloads'
import {
  notifyPluginHook,
  PluginHookDeniedError,
  pluginHookWanted,
  runPluginHook
} from '../../plugins/hooks/plugin-hook-dispatch'
import { readAgentToolCall, type AgentToolCall, type AgentToolCallOwner } from './agent-tool-call-reader'

/** Sent by hook scripts that print Orca's answer as Claude Code's PreToolUse decision. */
export const AGENT_TOOL_DECISION_HEADER = 'x-orca-hook-decision'
export const CLAUDE_PRE_TOOL_USE_DECISION = 'claude-pre-tool-use-v1'
// Why 6 s: the script waits 8 s at most, so Orca answers (or passes) before it gives up.
const DECISION_BUDGET_MS = 6_000

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function claudePreToolUse(fields: Record<string, unknown>): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...fields } })
}

export type AgentToolPluginBeforeVerdict =
  | { kind: 'allow'; updatedInput?: Record<string, unknown> }
  | { kind: 'deny'; reason: string }

export function notifyAgentToolPluginAfter(payload: AgentToolCall['payload']): void {
  if (pluginHookWanted('agent.tool.after')) {
    notifyPluginHook('agent.tool.after', payload)
  }
}

/** Evaluates `agent.tool.before` plugin hooks within DECISION_BUDGET_MS without coupling to wire format. */
export async function evaluateAgentToolPluginBefore(
  payload: AgentToolCall['payload']
): Promise<AgentToolPluginBeforeVerdict> {
  if (!pluginHookWanted('agent.tool.before')) {
    return { kind: 'allow' }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DECISION_BUDGET_MS)
  })
  try {
    const decided = await Promise.race([
      runPluginHook('agent.tool.before', PLUGIN_HOOK_SPECS['agent.tool.before'].payload, payload),
      budget
    ])
    const input = record(decided?.input)
    return input && JSON.stringify(input) !== JSON.stringify(payload.input)
      ? { kind: 'allow', updatedInput: input }
      : { kind: 'allow' }
  } catch (error) {
    return error instanceof PluginHookDeniedError
      ? { kind: 'deny', reason: `${error.pluginKey}: ${error.reason}` }
      : { kind: 'allow' }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Runs `agent.tool.before`/`.after` for one hook post. Returns Claude Code's PreToolUse answer
 * when the script asked for one (`deny`, or changed input that still goes through the person's
 * usual approval), else null: Orca then answers 204 and the agent carries on. Fails open.
 */
export async function answerAgentToolPluginHooks(
  source: AgentHookSource,
  body: unknown,
  headers: IncomingHttpHeaders,
  owner: AgentToolCallOwner
): Promise<string | null> {
  const wantsBefore = pluginHookWanted('agent.tool.before')
  if (!wantsBefore && !pluginHookWanted('agent.tool.after')) {
    return null
  }
  const call = readAgentToolCall(source, body, owner)
  if (!call) {
    return null
  }
  if (call.phase === 'after') {
    notifyPluginHook('agent.tool.after', call.payload)
    return null
  }
  const decides =
    source === 'claude' && headers[AGENT_TOOL_DECISION_HEADER] === CLAUDE_PRE_TOOL_USE_DECISION
  if (!wantsBefore || !decides) {
    notifyPluginHook('agent.tool.before', call.payload)
    return null
  }
  const verdict = await evaluateAgentToolPluginBefore(call.payload)
  if (verdict.kind === 'deny') {
    return claudePreToolUse({
      permissionDecision: 'deny',
      permissionDecisionReason: verdict.reason
    })
  }
  return verdict.updatedInput ? claudePreToolUse({ updatedInput: verdict.updatedInput }) : null
}

/**
 * Ends a hook post: 200 with the agent's decision when a plugin made one, else 204 as before.
 * `owner` is the event status ingestion accepted; null (rejected or fenced) skips plugins.
 */
export async function respondAfterAgentToolPluginHooks(
  res: ServerResponse,
  source: AgentHookSource,
  body: unknown,
  headers: IncomingHttpHeaders,
  owner: AgentToolCallOwner | null
): Promise<void> {
  // The usual case: no plugin listens, so answer at once without reading the call.
  if (!owner || (!pluginHookWanted('agent.tool.before') && !pluginHookWanted('agent.tool.after'))) {
    res.writeHead(204)
    res.end()
    return
  }
  // Why: the body is read, so the slowloris cap must not cut off a plugin still deciding.
  res.socket?.setTimeout(0)
  const answer = await answerAgentToolPluginHooks(source, body, headers, owner)
  if (answer) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(answer)
    return
  }
  res.writeHead(204)
  res.end()
}
