// Binds the desk to this host: its employees, their chats and their tools.
import { BACKGROUND_COMMAND } from '../pelago-tools/background/background-command-words'
import { randomUUID } from 'node:crypto'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../shared/agent-session/journal/agent-session-turn-notice'
import { toolEntrance, toolNewsForChat } from '../pelago-tools/entrance/tool-entrance-runtime'
import { isSessionToolEntrance } from '../mcp-servers/session-host-mcp-delivery'
import { routeBuiltInEmployeeQuestion } from '../bots/pelago-org/pelago-delegation-native-ask'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import type { EmployeeActionDesk } from './employee-action'
import { createEmployeeActionDesk } from './employee-action-desk'
import { createInstalledToolReader } from './employee-installed-tools'
import {
  employeeLookAroundReadScope,
  employeeOfSession,
  employeeToolContext,
  type EmployeeToolContextDeps,
  turnActsForOwner
} from './employee-tool-context'

/** The chat's line about a request that waits, as Pelago Direct writes it. */
export function approvalNoticeWriter(
  sessionId: string
): NonNullable<DirectToolDispatchContext['emitApprovalWaitNotice']> {
  return (text, approvalNotice) => {
    const host = getStructuredAgentSessionHost()
    if (!host) {
      return
    }
    void writeStructuredAgentSessionOrcaNote(host, sessionId, `approval-notice:${randomUUID()}`, {
      kind: 'status',
      tone: 'notice',
      presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
      text: scrubDirectToolText(text, []),
      ...(approvalNotice ? { approvalNotice } : {})
    }).catch((error: unknown) =>
      console.warn('[employee-actions] could not write an approval notice', error)
    )
  }
}

export function createRuntimeEmployeeActionDesk(deps: EmployeeToolContextDeps): EmployeeActionDesk {
  const tools = createInstalledToolReader(deps.runtime)
  const desk = createEmployeeActionDesk({
    employeeOf: (sessionId) => employeeOfSession(deps.runtime, sessionId),
    actsForOwner: (sessionId, turnId) => turnActsForOwner(deps, sessionId, turnId),
    context: (employee, input) =>
      employeeToolContext(deps, employee, {
        ...input,
        onNotice: approvalNoticeWriter(input.sessionId)
      }),
    installedTool: tools.find,
    isEntrance: isSessionToolEntrance,
    // A command in the background is none: letting time pass beside it, and then looking, may be the very order.
    hasOpenRequest: (sessionId) => toolEntrance()?.tickets.openOf(sessionId).some((row) => row.tool !== BACKGROUND_COMMAND) === true,
    readScope: ({ sessionId, folder }) =>
      employeeLookAroundReadScope(deps.runtime, sessionId, folder),
    askDelegator: (input) => routeBuiltInEmployeeQuestion(deps.runtime, input)
  })
  return { ...desk, toolNews: toolNewsForChat }
}
