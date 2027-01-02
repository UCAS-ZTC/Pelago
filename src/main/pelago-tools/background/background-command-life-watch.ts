// A command is never ended for its length. One that hangs would run for ever, so Pelago looks now and then whether it
// did anything at all since the last time; what shows no sign of life for hours is ended, and the employee hears why.
import type { FollowedCommand } from './background-commands'

/** Looked at every half hour; ended after this many looks in a row without the least change. */
export const COMMAND_LIFE_TIMES = { lookEveryMs: 30 * 60_000, silentLooks: 4 }

const silentWords = (): string =>
  `Pelago ended this command: for ${Math.round((COMMAND_LIFE_TIMES.lookEveryMs * COMMAND_LIFE_TIMES.silentLooks) / 60_000)} minutes it wrote nothing and used no processor time, so it was hanging.`

export class CommandLifeWatch {
  private readonly timers = new Map<FollowedCommand, ReturnType<typeof setTimeout>>()

  start(command: FollowedCommand): void {
    if (command.signOfLife && command.end && command.outcome === null && !this.timers.has(command)) {
      this.next(command, null, 0)
    }
  }

  stop(command: FollowedCommand): void {
    clearTimeout(this.timers.get(command))
    this.timers.delete(command)
  }

  private next(command: FollowedCommand, last: string | null, silent: number): void {
    const timer = setTimeout(() => void this.look(command, last, silent), COMMAND_LIFE_TIMES.lookEveryMs)
    timer.unref?.()
    this.timers.set(command, timer)
  }

  private async look(command: FollowedCommand, last: string | null, silent: number): Promise<void> {
    const sign = await command.signOfLife!().catch(() => null)
    if (!this.timers.has(command)) {
      return
    }
    const now = sign !== null && sign === last ? silent + 1 : 0
    if (now < COMMAND_LIFE_TIMES.silentLooks) {
      this.next(command, sign, now)
      return
    }
    this.stop(command)
    command.note = silentWords()
    command.end!()
  }
}
