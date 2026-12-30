// `Remove-Item test_*`: an employee clears away its own trial files. The names are looked up first, and each file
// is then deleted by the same rule as one that was named, with its content saved.
import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { posix } from 'node:path'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import {
  type DirectReadScope,
  hasUnsafeWindowsSegment,
  isEmployeeHome,
  isPlainEmployeeFile
} from './pelago-direct-plain-read'

const MAX_FILES = 30
const DELETE_PROGRAM_RE = /^(?:rm|del|erase|remove-item|ri)$/i
/** Not `-LiteralPath`, which takes a star for a letter, and nothing that goes into folders. */
const PLAIN_SWITCH_RE = /^(?:-f|-v|-fv|-vf|--force|-force|-path)$/i
const ON_ERROR_RE = /^-(?:erroraction|ea)$/i
/** Who the employee is and what it remembers is never cleared away by a pattern. */
const KEPT_FILES = ['SOUL.md', 'AGENTS.md', 'CLAUDE.md', 'MEMORY.md', 'USER.md', 'bot.json'] as const
const KEPT_RE = /^(?:(?:soul|agents|claude|memory|user)\.md|bot\.json|memory\/.*)$/i
const RESERVED_DEVICE_PATTERN_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|\ue000|\ue001|$)/i
/** The splitter takes no star, so it stands for one meanwhile. */
const [STAR, ANY_ONE] = ['\ue000', '\ue001']

function matcher(pattern: string): RegExp {
  const source = pattern
    .replace(/[.+^${}()|\\]/g, String.raw`\$&`)
    .replaceAll(STAR, '[^/]*')
    .replaceAll(ANY_ONE, '[^/]')
  return new RegExp(`^${source}$`, 'i')
}

/** Prepares wildcards and unquoted plain Windows paths without touching `\` inside quotes (prevents `\"` desync). */
function preparePatternCommand(raw: string): string {
  let out = ''
  let quote: "'" | '"' | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
        out += ch
      } else if (ch === '*') {
        out += STAR
      } else if (ch === '?') {
        out += ANY_ONE
      } else {
        out += ch
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      out += ch
    } else if (ch === '*') {
      out += STAR
    } else if (ch === '?') {
      out += ANY_ONE
    } else if (ch === '\\') {
      // Only fold unquoted single backslashes (not leading UNC `\\`); quoted backslashes stay for the tokenizer.
      out += raw[i + 1] === '\\' || i === 0 || raw[i - 1] === ' ' ? ch : '/'
    } else {
      out += ch
    }
  }
  return out
}

function isRealDirInsideHome(dir: string, home: string): boolean {
  const normDir = posix.normalize(dir).replace(/\/+$/, '')
  const normHome = posix.normalize(home).replace(/\/+$/, '')
  if (normDir.toLowerCase() !== normHome.toLowerCase() && !normDir.toLowerCase().startsWith(`${normHome.toLowerCase()}/`)) {
    return false
  }
  try {
    const realHome = posix.normalize(realpathSync(normHome).replaceAll('\\', '/')).replace(/\/+$/, '')
    const rel = normDir.length === normHome.length ? '' : normDir.slice(normHome.length + 1)
    let cur = normHome
    for (const seg of rel.split('/').filter(Boolean)) {
      cur = `${cur}/${seg}`
      const st = lstatSync(cur)
      if (st.isSymbolicLink() || !st.isDirectory()) {
        return false
      }
    }
    const realDir = posix.normalize(realpathSync(normDir).replaceAll('\\', '/')).replace(/\/+$/, '')
    return realDir.toLowerCase() === realHome.toLowerCase() || realDir.toLowerCase().startsWith(`${realHome.toLowerCase()}/`)
  } catch {
    return false
  }
}

/** The plain files one word of the command names; null when it may reach anything else. */
function filesOf(word: string, folder: string, home: string, scope: DirectReadScope): string[] | null {
  if (/^[\\/]{2}/.test(word)) {
    return null
  }
  const slashed = word.replaceAll('\\', '/')
  const placeholderCheck = slashed.replaceAll(STAR, 'x').replaceAll(ANY_ONE, 'x')
  if (hasUnsafeWindowsSegment(placeholderCheck.replace(/^[a-z]:/i, ''))) {
    return null
  }
  const path = posix.normalize(/^(?:[a-z]:)?\//i.test(slashed) ? slashed : `${folder}/${slashed}`)
  if (!path.toLowerCase().startsWith(`${home.toLowerCase()}/`) || /[[\]~$%]|(?:^|\/)\.\.(?:\/|$)/.test(slashed)) {
    return null
  }
  const [parent, name] = [posix.dirname(path), posix.basename(path)]
  const isPattern = name.includes(STAR) || name.includes(ANY_ONE)
  if (RESERVED_DEVICE_PATTERN_RE.test(name)) {
    return null
  }
  // On Windows, patterns like `SOUL.md.*` match `SOUL.md` (and `SOUL.md.`). Reject patterns matching protected files.
  if (
    isPattern &&
    parent.toLowerCase() === home.toLowerCase() &&
    KEPT_FILES.some((kept) => {
      const re = matcher(name)
      return re.test(kept) || re.test(`${kept}.`)
    })
  ) {
    return null
  }
  // A bare `*.*` says nothing about what is meant.
  if (parent.includes(STAR) || parent.includes(ANY_ONE) || (isPattern && (name.match(/[\p{L}\p{N}_-]/gu)?.length ?? 0) < 2)) {
    return null
  }
  if (!isRealDirInsideHome(parent, home)) {
    return null
  }
  const entries = isPattern
    ? readdirSync(parent, { withFileTypes: true }).filter((entry) => matcher(name).test(entry.name))
    : null
  if (entries?.some((entry) => !entry.isFile())) {
    return null
  }
  const paths = entries ? entries.map((entry) => `${parent}/${entry.name}`) : [path]
  return paths.every(
    (file) =>
      isPlainEmployeeFile(file, scope) &&
      !KEPT_RE.test(
        file
          .slice(home.length + 1)
          .split('/')
          .map((seg) => seg.replace(/[. ]+$/, ''))
          .join('/')
      )
  )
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
  const written = preparePatternCommand(command.trim())
  const [program, ...rest] = tokenizeStrictSingleCommand(written) ?? []
  if (!program || program.wasQuoted || !DELETE_PROGRAM_RE.test(program.text)) {
    return null
  }
  const home = posix.normalize(scope.launchDirectory!.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const atRaw = cwd?.trim()
  if (atRaw && (/^[\\/]{2}/.test(atRaw) || hasUnsafeWindowsSegment(atRaw.replace(/^[a-z]:/i, '')))) {
    return null
  }
  const at = atRaw?.replaceAll('\\', '/')
  const folder = at ? posix.normalize(/^(?:[a-z]:)?\//i.test(at) ? at : `${home}/${at}`).replace(/\/+$/, '') : home
  if (!isRealDirInsideHome(folder, home)) {
    return null
  }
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
