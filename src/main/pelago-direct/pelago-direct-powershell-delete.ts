// `rm "a" "b"` and `rm -rf x` are written for bash. PowerShell takes one place and flags of its own, so such a command
// fails whatever the owner answers: it is handed back with the form that runs, before anybody is asked.
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { isShell } from './pelago-direct-command-nesting'

const DELETES_RE = /^(?:rm|del|erase|ri|rd|rmdir|remove-item)$/
const TAKES_VALUE_RE = /^-(?:filter|include|exclude|erroraction|ea|stream|credential)$/i
const NAMES_PLACE_RE = /^-(?:path|literalpath|lp)$/i
/** `-rf`, `-f` (which could be `-Force` or `-Filter`) and `--force`. */
const BASH_FLAG_RE = /^-(?:[riv]*f[rfiv]*|-.*)$/i
const CMD_FLAG_RE = /^\/[a-z]$/i

type Read = { places: string[]; isRecursive: boolean; cannotRun: boolean }

function read({ args }: ShellCommand): Read {
  const places: string[] = []
  let positions = 0
  let hasBashFlag = false
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    if (TAKES_VALUE_RE.test(arg)) {
      i += 1
    } else if (arg.startsWith('-') && !NAMES_PLACE_RE.test(arg)) {
      hasBashFlag ||= BASH_FLAG_RE.test(arg)
    } else if (!NAMES_PLACE_RE.test(arg)) {
      // `"a", "b"` is one place written as a list.
      positions += args[i - 1]?.endsWith(',') ? 0 : 1
      if (!CMD_FLAG_RE.test(arg)) {
        places.push(...(arg.includes(',') ? arg.split(',').filter(Boolean) : [arg]))
      }
    }
  }
  return {
    places,
    isRecursive: args.some((arg) => /^-(?:re\w*|[fiv]*r[rfiv]*|-recursive)$|^\/s$/i.test(arg)),
    cannotRun: positions > 1 || hasBashFlag
  }
}

/** Null when it can run, or when it is not plain which shell runs it. */
export function unrunnableDeleteReason(command: string, platform: NodeJS.Platform): string | null {
  const commands = platform === 'win32' ? (commandReadings(command.trim())[0]?.commands ?? []) : []
  if (commands.some(({ program }) => isShell(program) || program === 'wsl')) {
    return null
  }
  const deletes = commands.filter(({ program }) => DELETES_RE.test(program)).map(read)
  if (!deletes.some(({ cannotRun }) => cannotRun)) {
    return null
  }
  const places = [...new Set(deletes.flatMap((found) => found.places))]
  const flag = places.some((place) => /[*?]/.test(place)) ? '-Path' : '-LiteralPath'
  const named = places.map((place) => (/[$\x60"]/.test(place) ? `'${place}'` : `"${place}"`)).join(',')
  const recurse = deletes.some(({ isRecursive }) => isRecursive) ? ' -Recurse -Force' : ''
  return `Nothing of this was run, and your owner was not asked. This form of a delete does not run here: PowerShell takes one place after it, or a list with commas, and none of the flags of bash. Write it like this: Remove-Item ${flag} ${named}${recurse}`
}
