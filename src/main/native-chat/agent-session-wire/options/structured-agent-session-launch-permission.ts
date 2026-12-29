import type { StructuredAgentSessionAttachContext } from '../acquisition/structured-agent-session-attach-context'
import type { StructuredAgentSessionAttachLock } from '../acquisition/structured-agent-session-attach-lock'
import { continuingStructuredAgentSessionCompilerPermission } from '../delivery/structured-agent-session-handing-over'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentChatPermissionModes,
  savedChatPermissionMode
} from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import { asksBySheet } from '../../../../shared/ztc-bots/pelago-governed-engines'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { StructuredAgentSessionHostDeps } from '../host/structured-agent-session-host-types'

type PermissionDeps = Pick<
  StructuredAgentSessionHostDeps,
  'agents' | 'readOnlyRun' | 'answeredByCompanyRules'
>

/** null for unregistered agents or agents without permission modes. */
export async function structuredAgentSessionLaunchPermission(
  deps: PermissionDeps,
  record: Pick<AgentSessionRecord, 'sessionId' | 'provider' | 'permissionMode'>
): Promise<AgentChatPermissionChoice | null> {
  return structuredAgentSessionImmediatePermission(deps, record)
}

/** A synchronous admission read for providers whose modes need no model-catalog evidence. */
export function structuredAgentSessionImmediatePermission(
  deps: PermissionDeps,
  record: Pick<AgentSessionRecord, 'sessionId' | 'provider' | 'permissionMode'>
): AgentChatPermissionChoice | null {
  const support = agentChatPermissionModes(record.provider)
  if (!support || !deps.agents.definition(record.provider)) {
    return null
  }
  // Its child asks whatever the chat chose; reading the chat's mode here would replace the child, again and again.
  if (deps.readOnlyRun?.(record.sessionId)) {
    return 'ask'
  }
  const saved = savedChatPermissionMode(support, record.permissionMode)
  // What needs no question the rules answer at once, so asking costs the owner nothing.
  return saved !== null &&
    saved !== 'ask' &&
    saved !== 'accept-edits' &&
    asksBySheet(record.provider) &&
    record.provider !== 'pelago-direct' &&
    deps.answeredByCompanyRules?.(record.sessionId)
    ? savedChatPermissionMode(support, 'accept-edits')
    : saved
}

/** Only the exact live, positively unwritten input pins its acquisition compiler to Auto. */
export function structuredAgentSessionInputCompilerPermission(
  journal: Parameters<typeof continuingStructuredAgentSessionCompilerPermission>[0] | undefined,
  startedFor?: string
): 'auto' | undefined {
  return journal && startedFor
    ? continuingStructuredAgentSessionCompilerPermission(journal, startedFor)
    : undefined
}

/** Read the live continuation at invocation, before ordinary asynchronous launch resolution. */
export function structuredAgentSessionAttachPermission(
  context: Pick<StructuredAgentSessionAttachContext, 'deps' | 'sessions'>,
  options: { startedFor?: string },
  lock: Pick<StructuredAgentSessionAttachLock, 'wait'>
): (record: AgentSessionRecord) => Promise<AgentChatPermissionChoice | undefined> {
  return async (record) =>
    structuredAgentSessionInputCompilerPermission(
      context.sessions.get(record.sessionId)?.journal,
      options.startedFor
    ) ??
    (await lock.wait(structuredAgentSessionLaunchPermission(context.deps, record))) ??
    undefined
}
