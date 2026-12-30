// `Remove-Item test_*`: an employee clears away its own trial files. The names are looked up first, and each file
// is then deleted by the same rule as one that was named, with its content saved.
import { readdirSync } from 'node:fs'
import { posix } from 'node:path'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { type DirectReadScope, isEmployeeHome, isPlainEmployeeFile } from './pelago-direct-plain-read'

const MAX_FILES = 30
const DELETE_PROGRAM_RE = /^(?:rm|del|erase|remove-item|ri)$/i
/** Not `-LiteralPath`, which takes a star for a letter, and nothing that goes into folders. */
const PLAIN_SWITCH_RE = /^(?:-f|-v|-fv|-vf|--force|-force|-path)$/i
const ON_ERROR_RE = /^-(?:erroraction|ea)$/i
/** Who the employee is and what it remembers is never cleared away by a pattern. */
const KEPT_RE = /^(?:(?:soul|agents|claude|memory)\.md|bot\.json|memory\/.*)$/i
/** The splitter takes no star, so it stands for one meanwhile. */
const [STAR, ANY_ONE] = ['\ue000', '\ue001']

function matcher(pattern: string): RegExp {
  const source = pattern
    .replace(/[.+^${}()|\\]/g, String.raw`\$&`)
    .replaceAll(STAR, '[^/]*')
    .replaceAll(ANY_ONE, '[^/]')
  return new RegExp(`^${source}$`, 'i')
}

/** The plain files one word of the command names; null when it may reach anything else. */
function filesOf(word: string, folder: string, home: string, scope: DirectReadScope): string[] | null {
  const path = posix.normalize(/^(?:[a-z]:)?\//i.test(word) ? word : `${folder}/${word}`)
  if (!path.toLowerCase().startsWith(`${home.toLowerCase()}/`) || /[[\]~$%]|(?:^|\/)\.\.(?:\/|$)/.test(word)) {
    return null
  }
  const [parent, name] = [posix.dirname(path), posix.basename(path)]
  const isPattern = name.includes(STAR) || name.includes(ANY_ONE)
  // A bare `*.*` says nothing about what is meant.
  if (parent.includes(STAR) || parent.includes(ANY_ONE) || (isPattern && (name.match(/[\p{L}\p{N}_-]/gu)?.length ?? 0) < 2)) {
    return null
  }
  const entries = isPattern
    ? readdirSync(parent, { withFileTypes: true }).filter((entry) => matcher(name).test(entry.name))
    : null
  if (entries?.some((entry) => !entry.isFile())) {
    return null
  }
  const paths = entries ? entries.map((entry) => `${parent}/${entry.name}`) : [path]
  return paths.every((file) => isPlainEmployeeFile(file, scope) && !KEPT_RE.test(file.slice(home.length + 1)))
    ? paths
    : null
}

/** The files that a delete command with a pattern means, all of them plain files in the employee's own home; null
 *  for every other command. An empty list: nothing is there to delete. */
export function ownFilesOfPatternDelete(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope
): string[] | null {
  if (!/[*?]/.test(command) || scope.actsForOwner === false || !isEmployeeHome(scope.launchDirectory)) {
    return null
  }
  const written = command.trim().replaceAll('\\', '/').replaceAll('*', STAR).replaceAll('?', ANY_ONE)
  const [program, ...rest] = tokenizeStrictSingleCommand(written) ?? []
  if (!program || program.wasQuoted || !DELETE_PROGRAM_RE.test(program.text)) {
    return null
  }
  const home = posix.normalize(scope.launchDirectory!.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const at = cwd?.trim().replaceAll('\\', '/')
  const folder = at ? posix.normalize(/^(?:[a-z]:)?\//i.test(at) ? at : `${home}/${at}`).replace(/\/+$/, '') : home
  const files: string[] = []
  try {
    for (let i = 0; i < rest.length; i += 1) {
      const { text, wasQuoted } = rest[i]!
      if (!wasQuoted && ON_ERROR_RE.test(text) && /^(?:silentlycontinue|ignore|stop)$/i.test(rest[i + 1]?.text ?? '')) {
        i += 1
        continue
      }
      if (!wasQuoted && PLAIN_SWITCH_RE.test(text)) {
        continue
      }
      for (const word of text.split(',')) {
        const named = word === '' || word.startsWith('-') ? null : filesOf(word, folder, home, scope)
        if (named === null) {
          return null
        }
        files.push(...named)
      }
    }
  } catch {
    // The folder could not be read, so nobody knows what would go.
    return null
  }
  return files.length <= MAX_FILES ? [...new Set(files)] : null
}
