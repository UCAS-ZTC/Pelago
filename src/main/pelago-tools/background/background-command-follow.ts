// A turn may end while a command it started runs on. Then the work is not over: the command becomes an open request of
// the chat, as one of the tool entrance that waits for a yes. That holds a task, a workflow's step and a scheduled run
// open, is written down for a restart, ends with a stop, and wakes the chat with what came out of it.
import { expandSessionLineageIds } from '../../bots/pelago-org/pelago-session-lineage-ids'
import { botGroupRoomOfSession } from '../../bots/bot-group-runtime'
import { isSubrunChat } from '../../bots/pelago-model-routing/pelago-model-subrun-registry'
import { employeeOfSession } from '../../employee-actions/employee-tool-context'
import { chatIsIdle } from '../../external-conversations/external-conversation-chat'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { boundUtf8HeadTail, scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { SELF_WAKE_FALLBACK_MS } from '../../runtime/orchestration/workers/turn-stops/chat-worker-background-wake'
import type { AgentTurnOutcome } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import type { ResultMessage } from '../entrance/tool-result-turns'
import type { ToolTicketRow, ToolTickets } from '../entrance/tool-tickets'
import { tellOfCommands, type CommandsTold } from './background-command-delivery'
import {
  backgroundCommandsOf,
  type BackgroundCommandEnd,
  commandGone,
  type FollowedCommand,
  onBackgroundCommands,
  stopCommands,
  turnOfStopEnded
} from './background-commands'
import { CommandLifeWatch } from './background-command-life-watch'
import { BACKGROUND_COMMAND } from './background-command-words'

const MAX_OUTPUT_BYTES = 8 * 1024

/** `askAfter`: a command that runs this long past its turn is asked about once, and then holds nothing any more. */
export const BACKGROUND_COMMAND_TIMES = { askAfterMs: 30 * 60_000, selfWakeMs: SELF_WAKE_FALLBACK_MS }

type Followed = {
  command: FollowedCommand
  row: () => ToolTicketRow | undefined
  ticketId: string
  settle: (end: BackgroundCommandEnd) => void
  timer?: ReturnType<typeof setTimeout>
}

type Ports = {
  runtime: OrcaRuntimeService
  tickets: () => ToolTickets
  messageSent: (row: ToolTicketRow, message: ResultMessage) => void
}

const keyOf = ({ sessionId, id }: Pick<FollowedCommand, 'sessionId' | 'id'>): string => `${sessionId} ${id}`
const isResting = (sessionId: string): boolean => chatIsIdle(getStructuredAgentSessionHost(), sessionId)

export const isCommandRow = (row: Pick<ToolTicketRow, 'tool'>): boolean => row.tool === BACKGROUND_COMMAND

export class BackgroundCommandFollow {
  private readonly followed = new Map<string, Followed>()
  private readonly life = new CommandLifeWatch()

  constructor(private readonly ports: Ports) {
    onBackgroundCommands({
      ended: (command) => this.ended(command),
      gone: (command) => {
        this.life.stop(command)
        this.leave(command)
      },
      tells: (sessionId) => this.employeeOf(sessionId) !== null
    })
  }

  /** Told before anybody else hears that the turn ended. */
  turnEnded(sessionId: string, outcome: AgentTurnOutcome | undefined): void {
    turnOfStopEnded(sessionId)
    const commands = backgroundCommandsOf(sessionId)
    if (commands.length === 0) {
      return
    }
    const botId = this.employeeOf(sessionId)
    const isFailed = outcome === 'failure' || outcome === 'interruption'
    for (const command of commands) {
      if (outcome === 'cancellation') {
        // Somebody stopped the turn: nothing starts here by itself. The command may be an older one and goes on.
        command.holds = false
        this.leave(command)
      } else if (botId === null ? command.outcome !== null : command.outcome !== null && command.wakesItself) {
        // Not an employee's, or the engine's own turn has just dealt with it.
        commandGone(sessionId, command.id)
      } else if (botId !== null) {
        // A failed turn ends a task or a step; the owner's own chat still hears what came of its command.
        const isOver = isFailed && !this.isMainChat(sessionId)
        command.holds = !isOver && !command.isAsked
        if (!isOver && (command.holds || command.outcome !== null) && !this.followed.has(keyOf(command))) {
          this.follow(command, botId)
        }
      }
    }
  }

  /** The time or the money of a run is used up, all automatic work stops, or the employee is gone. */
  stop(sessionId: string): void {
    stopCommands(sessionId, !isResting(sessionId))
  }

  /** Brings what is known about ended commands into the resting chat; `cut`: rows an earlier run of the app left. */
  async tell(
    sessionId: string,
    rows: readonly ToolTicketRow[],
    isAfterRestart: boolean,
    delivered: (row: ToolTicketRow, message: ResultMessage | null) => Promise<void>
  ): Promise<void> {
    const known = rows.map((row) => [...this.followed.values()].find(({ ticketId }) => ticketId === row.ticketId))
    const told = await this.send(sessionId, rows, isAfterRestart ? 'cut' : 'ended', known)
    if (told === 'later') {
      return
    }
    for (const [index, row] of rows.entries()) {
      const command = known[index]?.command
      if (told === 'refused' && command) {
        // Tried again when a turn ends here; until then nothing waits for it.
        command.holds = false
        this.leave(command)
        continue
      }
      await delivered(row, typeof told === 'string' ? null : told)
      if (command) {
        commandGone(sessionId, command.id)
      }
    }
  }

  private async send(
    sessionId: string,
    rows: readonly ToolTicketRow[],
    news: 'ended' | 'cut' | 'running',
    known: readonly (Followed | undefined)[]
  ): Promise<CommandsTold> {
    const tellEngine = (isTold: boolean): void =>
      news === 'ended' ? known.forEach((entry) => entry?.command.told?.(isTold)) : undefined
    tellEngine(true)
    const told = await tellOfCommands(this.ports.runtime, sessionId, rows, news, {
      isOutside: known.some((entry) => entry?.command.outcome?.isOutside === true)
    }).catch((error: unknown): CommandsTold => {
      console.warn('[background-commands] a chat could not be told about a command', error)
      return 'refused'
    })
    if (told === 'later' || told === 'refused') {
      tellEngine(false)
    }
    return told
  }

  private follow(command: FollowedCommand, botId: string): void {
    const { promise, resolve } = Promise.withResolvers<BackgroundCommandEnd>()
    const { sessionId, id, label, startedAt } = command
    const entry: Followed = {
      command,
      ticketId: '',
      settle: resolve,
      row: () => this.ports.tickets().openOf(sessionId).find((row) => row.ticketId === entry.ticketId)
    }
    this.followed.set(keyOf(command), entry)
    this.life.start(command)
    entry.ticketId = this.ports.tickets().follow({
      botId,
      sessionId,
      id,
      tool: BACKGROUND_COMMAND,
      label,
      startedAt,
      run: async (signal) => {
        // The matter was stopped, its time is up, or the employee is gone.
        signal.addEventListener('abort', () => {
          this.forget(entry)
          resolve({ text: '', isError: true })
          command.stop?.()
          commandGone(sessionId, id)
        }, { once: true })
        const end = await promise
        const secrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
        const text = boundUtf8HeadTail(scrubDirectToolText(end.text, secrets), MAX_OUTPUT_BYTES).text
        return { text: [command.note, text].filter(Boolean).join('\n'), isError: end.isError }
      }
    })
    if (command.outcome) {
      resolve(command.outcome)
    } else {
      this.askLater(entry)
    }
  }

  private ended(command: FollowedCommand): void {
    this.life.stop(command)
    const { sessionId, id } = command
    const entry = this.followed.get(keyOf(command))
    if (!entry) {
      // While a turn runs its end decides. After a stop nobody is woken; one that was asked about is still told.
      const botId = command.isAsked && isResting(sessionId) ? this.employeeOf(sessionId) : null
      if (botId !== null) {
        this.follow(command, botId)
      }
      return
    }
    clearTimeout(entry.timer)
    if (!command.wakesItself) {
      entry.settle(command.outcome!)
    } else if (!isResting(sessionId)) {
      commandGone(sessionId, id)
    } else {
      // The engine is about to begin a turn with it. Only when it does not, the employee is told here.
      entry.timer = setTimeout(() => {
        if (isResting(sessionId)) {
          entry.settle(command.outcome!)
        }
      }, BACKGROUND_COMMAND_TIMES.selfWakeMs)
      entry.timer.unref?.()
    }
  }

  private askLater(entry: Followed): void {
    entry.timer = setTimeout(() => void this.ask(entry), BACKGROUND_COMMAND_TIMES.askAfterMs)
    entry.timer.unref?.()
  }

  private async ask(entry: Followed): Promise<void> {
    const { command } = entry
    const { sessionId } = command
    const row = entry.row()
    if (this.followed.get(keyOf(command)) !== entry || command.outcome || !row) {
      return
    }
    if (!isResting(sessionId)) {
      this.askLater(entry)
      return
    }
    const told = await this.send(sessionId, [row], 'running', [entry])
    if (told === 'later') {
      this.askLater(entry)
      return
    }
    if (typeof told !== 'string') {
      this.ports.messageSent(row, told)
    }
    if (!command.outcome) {
      command.isAsked = true
      command.holds = false
      this.leave(command)
    }
  }

  private isMainChat(sessionId: string): boolean {
    const ids = expandSessionLineageIds(sessionId)
    return this.ports.runtime.bots.list().some((bot) => Boolean(bot.chatSessionId) && ids.includes(bot.chatSessionId!))
  }

  /** The employee whose chat it is. A room takes no message of this kind, and a sub-agent's answer went out already. */
  employeeOf(sessionId: string): string | null {
    const { runtime } = this.ports
    return isSubrunChat(sessionId) || botGroupRoomOfSession(runtime, sessionId)
      ? null
      : (employeeOfSession(runtime, sessionId)?.bot.id ?? null)
  }

  private forget(entry: Followed): void {
    clearTimeout(entry.timer)
    this.followed.delete(keyOf(entry.command))
  }

  /** No longer an open request of the chat; the command itself goes on. */
  private leave(command: FollowedCommand): void {
    const entry = this.followed.get(keyOf(command))
    if (entry) {
      this.forget(entry)
      void this.ports.tickets().delivered(entry.ticketId)
    }
  }
}
