// Where common programs write by their own switches and words, besides `>` and besides copying.
import type { ShellCommand } from './pelago-direct-command-words'

export type ShellOutputs = {
  /** Files that get new content. */
  writes: string[]
  /** Files that are changed in place or added to. */
  edits: string[]
  /** The folder an archive is unpacked into. */
  unpacksInto: string | null
}

const WRITERS = new Set([
  'set-content',
  'out-file',
  'tee',
  'tee-object',
  'clear-content',
  'clc',
  'truncate'
])
const ADDERS = new Set(['add-content', 'ac'])
const AWK_WRITES_RE = /(>>?)\s*"([^"]+)"/g

/** The word after a switch, or the rest of the switch itself: `-d out`, `-oout`, `--directory=out`. */
function valueOf(args: readonly string[], flag: RegExp): string | null {
  for (const [index, arg] of args.entries()) {
    const found = flag.exec(arg)
    if (found) {
      return found[1] || (args[index + 1] ?? null)
    }
  }
  return null
}

function unpackFolder({ program, args }: ShellCommand): string | null {
  switch (program) {
    case 'unzip':
      return args.some((arg) => /^-[a-z]*[lptvzZ]/.test(arg))
        ? null
        : (valueOf(args, /^-d(.*)$/) ?? '.')
    case 'tar':
    case 'bsdtar':
      return args.some(
        (arg, index) =>
          /^--(?:extract|get)$|^-[a-zA-Z]*x/.test(arg) || (index === 0 && /^[a-zA-Z]*x/.test(arg))
      )
        ? (valueOf(args, /^(?:-C|--directory=?)(.*)$/) ?? '.')
        : null
    case '7z':
    case '7za':
      return /^[xe]$/.test(args[0] ?? '') ? (valueOf(args, /^-o(.+)$/) ?? '.') : null
    case 'expand-archive':
      return (
        valueOf(args, /^-des[a-z]*()$/i) ?? args.filter((arg) => !arg.startsWith('-'))[1] ?? '.'
      )
    default:
      return null
  }
}

export function outputsOf(command: ShellCommand): ShellOutputs {
  const { program, args } = command
  const named = args.filter(
    (arg, index) => !arg.startsWith('-') && !(program === 'truncate' && args[index - 1] === '-s')
  )
  const outputs: ShellOutputs = { writes: [], edits: [], unpacksInto: unpackFolder(command) }
  if (WRITERS.has(program) || ADDERS.has(program)) {
    const adds = ADDERS.has(program) || args.some((arg) => /^-(?:a|append)$|^--append$/i.test(arg))
    outputs[adds ? 'edits' : 'writes'].push(...(program === 'tee' ? named : named.slice(0, 1)))
  } else if (program === 'sort') {
    outputs.writes.push(
      ...[valueOf(args, /^(?:-[a-zA-Z]*o|--output=?)(.*)$/)].filter((file) => file !== null)
    )
  } else if (/^[gmn]?awk$/.test(program)) {
    for (const [, sign, file] of args.join('\n').matchAll(AWK_WRITES_RE)) {
      outputs[sign === '>' ? 'writes' : 'edits'].push(file!)
    }
  } else if (
    /^(?:g?sed|perl|ruby)$/.test(program) &&
    args.some((arg) => /^-[a-zA-Z]*i|^--in-place/.test(arg))
  ) {
    outputs.edits.push(...named)
  }
  return outputs
}
