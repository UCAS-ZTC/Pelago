// Programs that are started to stay: a web page, a tunnel, a watcher. They never end by themselves, so no work waits for
// their end. Any other command is waited for, and asked about when it takes very long.
import { commandReadings } from '../../pelago-direct/pelago-direct-command-words'
import { serverCommandOf } from '../../pelago-direct/pelago-direct-page-server-command'

const WATCHERS: ReadonlySet<string> = new Set(['nodemon', 'watchexec', 'chokidar', 'entr', 'fswatch', 'inotifywait', 'watch'])
/** `tail -f`, `tsc --watch`, `Get-Content log.txt -Wait`. */
const WATCHES = (program: string, args: readonly string[]): boolean =>
  WATCHERS.has(program) ||
  args.some((arg) => /^--watch(?:=|$)/.test(arg)) ||
  (program === 'tail' && args.some((arg) => /^(?:-[a-z]*f[a-z]*|-F|--follow(?:=.*)?)$/.test(arg))) ||
  (/^(?:get-content|gc|cat|type)$/.test(program) && args.some((arg) => /^-wait$/i.test(arg)))

export function isStartedToStay(command: string): boolean {
  try {
    return (
      serverCommandOf(command, undefined, '.') !== null ||
      commandReadings(command).some(({ commands }) => commands.some(({ program, args }) => WATCHES(program, args)))
    )
  } catch {
    return false
  }
}
