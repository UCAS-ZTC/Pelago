// What a chat's engine still runs after the turn that started it, told by each engine in the same way: Pelago Direct when
// it puts a command into the background, Codex and Antigravity when a turn ends before its command does.
// The turn's end is then not the end of the work; the company's side listens here and wakes the employee.

export type BackgroundCommand = {
  sessionId: string
  id: string
  /** What was started, as the employee wrote it. */
  label: string
  startedAt: number
  /** The engine begins a turn with its outcome by itself. */
  wakesItself?: boolean
  stop?: () => void
  /** Changes whenever the command did anything; null when that cannot be told. Without it Pelago never ends the command. */
  signOfLife?: () => Promise<string | null>
  /** Ends its program, and with it the command: what it wrote until then is its outcome. */
  end?: () => void
  /** Before the employee is told here, and again with `false` when that did not reach it: the engine may not tell it too. */
  told?: (isTold: boolean) => void
}

/** `isOutside`: it holds text from outside the company. */
export type BackgroundCommandEnd = { text: string; isError: boolean; isOutside?: boolean }

/** `holds`: the work that started it is not over before its outcome was taken. */
export type FollowedCommand = BackgroundCommand & {
  outcome: BackgroundCommandEnd | null
  holds: boolean
  /** The employee was asked about it, so its work no longer depends on it. */
  isAsked?: boolean
  /** Why Pelago ended it. */
  note?: string
}

export type BackgroundCommandListener = {
  ended: (command: FollowedCommand) => void
  /** Nobody waits for it any more: its outcome was taken within a turn, or it was stopped. */
  gone: (command: FollowedCommand) => void
  /** Whether this chat is told when a command of it ends. */
  tells: (sessionId: string) => boolean
}

const ENGINE_LOST = 'The program it ran in ended unexpectedly, and this command with it.'

const chats = new Map<string, Map<string, FollowedCommand>>()
let listener: BackgroundCommandListener | null = null

export function onBackgroundCommands(next: BackgroundCommandListener | null): void {
  listener = next
}

export const isWokenAfterCommands = (sessionId: string): boolean => listener?.tells(sessionId) === true

export const backgroundCommandsOf = (sessionId: string): FollowedCommand[] => [...(chats.get(sessionId)?.values() ?? [])]

/** The commands the work of this chat still waits for, also one that ended and whose outcome nobody took yet. */
export const heldByCommands = (sessionId: string): FollowedCommand[] =>
  backgroundCommandsOf(sessionId).filter(({ holds }) => holds)

/** The work of these chats is being stopped while a turn runs: what that turn leaves behind ends too. */
const stopping = new Set<string>()

export function stopCommands(sessionId: string, turnRuns: boolean): void {
  if (turnRuns) {
    stopping.add(sessionId)
  }
  for (const command of backgroundCommandsOf(sessionId)) {
    command.stop?.()
    commandGone(sessionId, command.id)
  }
}

export const turnOfStopEnded = (sessionId: string): boolean => stopping.delete(sessionId)

export function commandRunsOn(command: BackgroundCommand): void {
  if (stopping.has(command.sessionId)) {
    command.stop?.()
    return
  }
  const known = chats.get(command.sessionId) ?? new Map<string, FollowedCommand>()
  if (!known.has(command.id)) {
    chats.set(command.sessionId, known.set(command.id, { ...command, outcome: null, holds: true }))
  }
}

export function commandEnded(sessionId: string, id: string, end: BackgroundCommandEnd): void {
  const command = chats.get(sessionId)?.get(id)
  if (command && command.outcome === null) {
    command.outcome = end
    listener?.ended(command)
  }
}

export function commandGone(sessionId: string, id: string): void {
  const known = chats.get(sessionId)
  const command = known?.get(id)
  if (!command) {
    return
  }
  known!.delete(id)
  if (known!.size === 0) {
    chats.delete(sessionId)
  }
  listener?.gone(command)
}

export const chatsWithCommands = (): string[] => [...chats.keys()]

/** With the engine its commands ended. One that was closed on purpose leaves nothing to wait for. */
export function commandsEndedWithEngine(sessionId: string, wasUnexpected: boolean): void {
  stopping.delete(sessionId)
  for (const { id, outcome } of backgroundCommandsOf(sessionId)) {
    if (!wasUnexpected) {
      commandGone(sessionId, id)
    } else if (outcome === null) {
      commandEnded(sessionId, id, { text: ENGINE_LOST, isError: true })
    }
  }
}

/** The app ends: what still runs stays written down, and its chat is told after the next start. */
export function forgetBackgroundCommands(): void {
  chats.clear()
  stopping.clear()
}
