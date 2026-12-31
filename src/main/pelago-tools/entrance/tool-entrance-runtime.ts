// The host's tool entrance, bound to its employees, their chats and the company's database.
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { AgentTurnOutcome } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import {
  hasPendingExecutionApprovalForSession,
  onExecutionApprovalPendingChanged
} from '../../bots/pelago-org/pelago-exec-approval-registry'
import { botToolRelay } from '../../bots/tool-relay/bot-tool-relay'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { employeeOfSession } from '../../employee-actions/employee-tool-context'
import { runEmployeeToolRequest } from '../../employee-actions/employee-tool-request'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { deliverToolResults } from './tool-entrance-delivery'
import { ToolEntrance } from './tool-entrance'
import { entranceToolsFor } from './tool-entrance-tools'
import type { ToolTicketRow } from './tool-tickets'

let installed: { runtime: OrcaRuntimeService; entrance: ToolEntrance } | null = null

export function installToolEntrance(runtime: OrcaRuntimeService): ToolEntrance {
  if (installed?.runtime === runtime) {
    return installed.entrance
  }
  const store = () => runtime.pelagoOrg.store()
  const entrance = new ToolEntrance({
    version: hasAppEnvironment() ? getAppEnvironment().getVersion() : '0',
    isOn: async () => (await readZtcSharedDefaults()).toolEntranceEnabled,
    employeeOf: (sessionId) => employeeOfSession(runtime, sessionId),
    toolsOf: (employee) => entranceToolsFor(runtime, employee),
    run: ({ employee, sessionId, tool, args, signal }) =>
      runEmployeeToolRequest(runtime, { bot: employee.bot, sessionId, tool, args, signal }),
    keys: {
      save: (row) => store().saveToolEntranceKey(row),
      find: (keyHash) => store().findToolEntranceKey(keyHash)
    },
    tickets: {
      save: (row) => store().saveToolTicket(row),
      markDelivered: (ticketId) => store().markToolTicketDelivered(ticketId)
    },
    hasOpenSheet: (sessionId) => hasPendingExecutionApprovalForSession(sessionId),
    onSheetsChanged: onExecutionApprovalPendingChanged,
    onDeferredSettled: (row) => void deliver(runtime, row.sessionId, false)
  })
  installed = { runtime, entrance }
  botToolRelay.toolEntrance = entrance
  return entrance
}

/** The entrance of this host; null before its first chat. */
export const toolEntrance = (): ToolEntrance | null => installed?.entrance ?? null

function deliver(runtime: OrcaRuntimeService, sessionId: string, turnHasEnded: boolean): Promise<void> {
  const tickets = toolEntrance()?.tickets
  return tickets
    ? deliverToolResults(
        runtime,
        sessionId,
        () => tickets.undelivered(sessionId),
        (ticketId) => tickets.delivered(ticketId),
        { turnHasEnded }
      ).catch((error: unknown) => console.warn('[tool-entrance] a result was not delivered', error))
    : Promise.resolve()
}

/** A turn somebody stopped ends the work it asked for. Any other end lets finished results in, also when the engine
 *  died: its request goes on here and its result wakes the chat. */
export function toolEntranceTurnEnded(
  runtime: OrcaRuntimeService,
  sessionId: string,
  ended?: { outcome?: AgentTurnOutcome }
): void {
  if (ended?.outcome === 'cancellation') {
    toolEntrance()?.tickets.stopWhere((row) => row.sessionId === sessionId)
    return
  }
  void deliver(runtime, sessionId, true)
}

/** Work that was taken back or whose chat is stopped, also when its turn was already over. */
export function stopToolRequestsOfSession(sessionId: string): void {
  toolEntrance()?.tickets.stopWhere((row) => row.sessionId === sessionId)
}

export function stopToolRequestsOfEmployee(botId: string): void {
  toolEntrance()?.tickets.stopWhere((row) => row.botId === botId)
}

/** All automatic runs were stopped: what they still have open ends too; the owner's own chats go on. */
export async function stopAutomaticToolRequests(runtime: OrcaRuntimeService): Promise<void> {
  for (const sessionId of toolEntrance()?.tickets.openSessions() ?? []) {
    if (await isAutomaticSessionOrigin(runtime, sessionId)) {
      stopToolRequestsOfSession(sessionId)
    }
  }
}

/** Requests an earlier run of the app left open: each chat is told once what is known about them. */
export async function reconcileToolEntranceOnStartup(runtime: OrcaRuntimeService): Promise<void> {
  const bySession = new Map<string, ToolTicketRow[]>()
  for (const row of await runtime.pelagoOrg.listUndeliveredToolTickets()) {
    bySession.set(row.sessionId, [...(bySession.get(row.sessionId) ?? []), row])
  }
  for (const [sessionId, rows] of bySession) {
    const left = new Map(rows.map((row) => [row.ticketId, row]))
    await deliverToolResults(
      runtime,
      sessionId,
      () => [...left.values()],
      async (ticketId) => {
        left.delete(ticketId)
        await runtime.pelagoOrg.store().markToolTicketDelivered(ticketId)
      },
      { isAfterRestart: true }
    ).catch((error: unknown) => console.warn('[tool-entrance] an open request was not reported', error))
  }
}
