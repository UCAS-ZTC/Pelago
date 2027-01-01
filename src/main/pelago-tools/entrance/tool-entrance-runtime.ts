// The host's tool entrance, bound to its employees, their chats and the company's database.
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { TOOL_ENTRANCE_ENGINES } from '../../../shared/ztc-bots/pelago-tool-entrance'
import type { AgentTurnOutcome } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import {
  hasPendingExecutionApprovalForSession,
  onExecutionApprovalPendingChanged
} from '../../bots/pelago-org/pelago-exec-approval-registry'
import { BackgroundCommandFollow, isCommandRow } from '../background/background-command-follow'
import { chatsWithCommands, heldByCommands } from '../background/background-commands'
import { isWaitingForToolStart } from '../../bots/pelago-company-tools/pelago-tool-start-waiting'
import { botToolRelay } from '../../bots/tool-relay/bot-tool-relay'
import { recordToolEntranceEnabled } from '../../bots/ztc-shared/pelago-calls-tools'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { employeeOfSession } from '../../employee-actions/employee-tool-context'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runEmployeeToolRequest } from '../../employee-actions/employee-tool-request'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { deliverToolResults } from './tool-entrance-delivery'
import { ToolEntrance } from './tool-entrance'
import { commandsAgainInstructions, updatedToolInstructions } from './tool-entrance-instructions'
import { chatHasToolEntrance } from './tool-entrance-chats'
import { entranceToolsFor } from './tool-entrance-tools'
import { ToolResultTurns, type ResultMessage } from './tool-result-turns'
import type { ToolTicketRow } from './tool-tickets'

export type ToolNews = { text: string; told: () => Promise<void> }

type Installed = {
  runtime: OrcaRuntimeService
  entrance: ToolEntrance
  resultTurns: ToolResultTurns
  /** Commands that run on after their turn; each is an open request too. */
  commands: BackgroundCommandFollow
  /** Requests an earlier run of the app left open, until their chats were told. */
  leftOpen: Map<string, ToolTicketRow>
  readLeftOpen: () => Promise<void>
}

let installed: Installed | null = null

export function installToolEntrance(runtime: OrcaRuntimeService): ToolEntrance {
  if (installed?.runtime === runtime) {
    return installed.entrance
  }
  const store = () => runtime.pelagoOrg.store()
  const entrance = new ToolEntrance({
    version: hasAppEnvironment() ? getAppEnvironment().getVersion() : '0',
    isOn: async () => (await readZtcSharedDefaults()).toolEntranceEnabled,
    employeeOf: (sessionId) => employeeOfSession(runtime, sessionId),
    toolsOf: (employee, sessionId) => entranceToolsFor(runtime, employee, sessionId),
    run: ({ employee, sessionId, tool, args, signal }) =>
      runEmployeeToolRequest(runtime, {
        bot: employee.bot,
        sessionId,
        tool,
        args,
        isDirectCall: true,
        signal
      }),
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
    onDeferredSettled: (row) => void deliver(runtime, row.sessionId, false),
    onClosed: () => resultTurns.changed()
  })
  const leftOpen = new Map<string, ToolTicketRow>()
  let reading: Promise<void> | undefined
  const readLeftOpen = (): Promise<void> =>
    (reading ??= runtime.pelagoOrg.listUndeliveredToolTickets().then((rows) => {
      // One this run opened meanwhile is not left over.
      const own = new Set(entrance.tickets.openSessions().flatMap((id) => entrance.tickets.openOf(id)).map((row) => row.ticketId))
      for (const row of rows.filter((entry) => !own.has(entry.ticketId))) {
        leftOpen.set(row.ticketId, row)
      }
    }))
  const resultTurns = new ToolResultTurns({
    list: (sessionId) => [
      ...entrance.tickets.openOf(sessionId),
      ...[...leftOpen.values()].filter((row) => row.sessionId === sessionId),
      // Also in the moment before the end of their turn is told here.
      ...heldByCommands(sessionId).map(({ startedAt }) => ({ sessionId, createdAt: startedAt }))
    ],
    ready: readLeftOpen
  })
  const commands = new BackgroundCommandFollow({
    runtime,
    tickets: () => entrance.tickets,
    messageSent: (row, message) => resultTurns.messageSent(row.ticketId, row, message)
  })
  installed = { runtime, entrance, resultTurns, commands, leftOpen, readLeftOpen }
  botToolRelay.toolEntrance = entrance
  // Prime the synchronous tool-entrance flag once on mount; unreadable defaults stay off.
  void readZtcSharedDefaults().catch(() => {
    recordToolEntranceEnabled(false)
  })
  return entrance
}

/** The entrance of this host; null before its first chat. */
export const toolEntrance = (): ToolEntrance | null => installed?.entrance ?? null

/** The tools of an employee's chat that its engine does not list, for the word beside a message that names one; null
 *  for every other chat. */
export async function chatToolsBesideList(sessionId: string): Promise<ReadonlySet<string> | null> {
  const provider = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)?.provider
  return provider && TOOL_ENTRANCE_ENGINES.has(provider)
    ? ((await toolEntrance()?.toolsBesideList(sessionId)) ?? null)
    : null
}

function deliver(runtime: OrcaRuntimeService, sessionId: string, turnHasEnded: boolean): Promise<void> {
  const tickets = toolEntrance()?.tickets
  return tickets
    ? deliverToolResults(
        runtime,
        sessionId,
        () => tickets.undelivered(sessionId),
        async (row, message) => {
          if (message) {
            installed?.resultTurns.messageSent(row.ticketId, row, message)
          }
          await tickets.delivered(row.ticketId)
        },
        { turnHasEnded, commands: installed!.commands }
      ).catch((error: unknown) => console.warn('[tool-entrance] a result was not delivered', error))
    : Promise.resolve()
}

/** A turn somebody stopped ends the work it asked for. Any other end lets finished results in, also when the engine
 *  died: its request goes on here and its result wakes the chat. */
export function toolEntranceTurnEnded(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string | undefined,
  ended?: { outcome?: AgentTurnOutcome }
): void {
  installed?.commands.turnEnded(sessionId, ended?.outcome)
  if (ended?.outcome === 'cancellation') {
    toolEntrance()?.tickets.stopWhere((row) => row.sessionId === sessionId)
    return
  }
  if (turnId !== undefined) {
    installed?.resultTurns.turnEnded(sessionId, turnId)
  }
  void deliver(runtime, sessionId, true)
}

/** Whether that turn ended only to wait for a request at the entrance, or for a tool: its end is then no result. */
export const isTurnWaitingForToolResult = (sessionId: string, turnId: string | undefined): boolean =>
  installed?.resultTurns.isUnfinished(sessionId, turnId) === true || isWaitingForToolStart(sessionId)

/** The message that opens the turn in which work of the chat goes on, once an open request has its result; null when
 *  nothing the chat asked at or after `since` is open. */
export const nextToolResultMessage = async (
  sessionId: string,
  since: number,
  signal?: AbortSignal
): Promise<ResultMessage | null> => (await installed?.resultTurns.next(sessionId, since, signal)) ?? null

/** Work that was taken back or whose chat is stopped, also when its turn was already over. */
export function stopToolRequestsOfSession(sessionId: string): void {
  installed?.commands.stop(sessionId)
  toolEntrance()?.tickets.stopWhere((row) => row.sessionId === sessionId)
}

export function stopToolRequestsOfEmployee(botId: string): void {
  chatsWithCommands()
    .filter((sessionId) => installed?.commands.employeeOf(sessionId) === botId)
    .forEach((sessionId) => installed?.commands.stop(sessionId))
  toolEntrance()?.tickets.stopWhere((row) => row.botId === botId)
}

/** All automatic runs were stopped: what they still have open ends too; the owner's own chats go on. */
export async function stopAutomaticToolRequests(runtime: OrcaRuntimeService): Promise<void> {
  for (const sessionId of new Set([...(toolEntrance()?.tickets.openSessions() ?? []), ...chatsWithCommands()])) {
    if (await isAutomaticSessionOrigin(runtime, sessionId)) {
      stopToolRequestsOfSession(sessionId)
    }
  }
}

/** Requests an earlier run of the app left open: each chat is told once what is known about them. */
export async function reconcileToolEntranceOnStartup(runtime: OrcaRuntimeService): Promise<void> {
  installToolEntrance(runtime)
  await readZtcSharedDefaults().catch(() => {
    recordToolEntranceEnabled(false)
  })
  const { leftOpen, readLeftOpen, resultTurns, commands } = installed!
  await readLeftOpen()
  for (const sessionId of new Set([...leftOpen.values()].map((row) => row.sessionId))) {
    await deliverToolResults(
      runtime,
      sessionId,
      () => [...leftOpen.values()].filter((row) => row.sessionId === sessionId),
      async (row, message) => {
        if (message) {
          resultTurns.messageSent(row.ticketId, row, message)
        }
        leftOpen.delete(row.ticketId)
        resultTurns.changed()
        await runtime.pelagoOrg.store().markToolTicketDelivered(row.ticketId)
      },
      { isAfterRestart: true, commands }
    ).catch((error: unknown) => console.warn('[tool-entrance] an open request was not reported', error))
  }
}

/** After a restart the chat itself is told about a command that was cut off; then nobody continues it a second time. */
export async function hearsOfCutCommand(sessionId: string): Promise<boolean> {
  await installed?.readLeftOpen().catch(() => undefined)
  return [...(installed?.leftOpen.values() ?? [])].some((row) => row.sessionId === sessionId && isCommandRow(row))
}

/** The app starts anew in a test. */
export function forgetToolEntranceForTests(): void {
  installed = null
}

/** What a chat that keeps its old instructions has to be told about these tools, or about having lost them; null when
 *  it knows.
 *  `isNewChat`: it was just begun with today's instructions. */
export async function toolNewsForChat(sessionId: string, isNewChat: boolean): Promise<ToolNews | null> {
  const hasTools = chatHasToolEntrance(sessionId)
  if (!installed || hasTools === undefined) {
    return null
  }
  const store = installed.runtime.pelagoOrg.store()
  const before = await store.readToolEntranceTold(sessionId)
  const text = hasTools ? updatedToolInstructions() : commandsAgainInstructions()
  // A chat that never had the tools has nothing to unlearn.
  if (before === text || (!hasTools && before === null)) {
    return null
  }
  const told = async (): Promise<void> => void (await store.saveToolEntranceTold(sessionId, text))
  if (isNewChat) {
    await told()
    return null
  }
  return { text, told }
}
