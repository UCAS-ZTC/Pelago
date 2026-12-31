// `rimraf dist && tsc`, `rm -f *.o`: nearly every project clears away its own output before it builds. Such a step is
// part of the build and no reason to ask; one that reaches out of the project, or into what is no output, still is.
import { posix } from 'node:path'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { hasUnsafeWindowsSegment } from './pelago-direct-plain-read'

const DELETES = new Set(['rm', 'rimraf', 'rmdir', 'del-cli'])
/** What a project keeps beside its output: its history, the settings of its programs, and what an employee remembers. */
const KEPT_RE =
  /^(?:\.(?:git\w*|env.*|orca|ssh|codex|claude|gemini|mcp\.json|npmrc|vscode)|memory|(?:soul|agents|claude|memory|user)\.md|bot\.json|package(?:-lock)?\.json|makefile|justfile|src|\*{1,2})(?:\/|$)/i

function isOwnOutput(word: string): boolean {
  const place = posix.normalize(word.replaceAll('\\', '/')).replace(/\/+$/, '')
  return (
    place !== '' &&
    !/^(?:\.|\/|~|[a-z]:)$|^(?:\/|~|[a-z]:|\.\.)|[$%\x60(){}]/i.test(place) &&
    !hasUnsafeWindowsSegment(place) &&
    !KEPT_RE.test(place)
  )
}

function deletesOwnOutput(part: string): boolean {
  // A wildcard is fine here: it stays below the folder of the project.
  const words = tokenizeStrictSingleCommand(part.trim().replaceAll('*', '\uE010'))?.map(({ text }) =>
    text.replaceAll('\uE010', '*')
  )
  const [program = '', ...args] = words?.[0] === 'npx' ? words.slice(1) : (words ?? [])
  const places = args.filter((arg) => !arg.startsWith('-'))
  return DELETES.has(program.toLowerCase()) && places.length > 0 && places.every(isOwnOutput)
}

/** The line of a project's script without the parts that only clear away its own output. */
export function withoutOwnDeletes(line: string): string {
  return line
    .split(/(\s*(?:&&|;)\s*)/)
    .map((part) => (deletesOwnOutput(part) ? 'true' : part))
    .join('')
}
