// Commands that only look at a server. Only what is listed here counts; anything else is a change.
import { posix } from 'node:path'
import type { OwnerServerStep } from '../bots/pelago-org/pelago-owner-said-so-server'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

type Rule = (args: readonly string[]) => boolean

const any: Rule = () => true
const none: Rule = (args) => args.length === 0
const only =
  (pattern: RegExp): Rule =>
  (args) =>
    args.every((arg) => pattern.test(arg))
const oneOf =
  (...lines: string[]): Rule =>
  (args) =>
    lines.includes(args.join(' '))

/** The first word says what is done, the others may be flags from the list or plain names. */
const views =
  (subcommands: string, flags: RegExp): Rule =>
  ([sub = '', ...args]) =>
    subcommands.split(' ').includes(sub) && args.every((arg) => !arg.startsWith('-') || flags.test(arg))

const FIND_FLAGS =
  /^-(?:name|iname|path|type|maxdepth|mindepth|size|mtime|mmin|newer|user|group|perm|empty|ls|print|not|a|o|\d+[a-zA-Z]?)$/
const JOURNAL_FLAGS =
  /^(?:-[unpbkrexo]|-n\d+|--(?:unit|lines|since|until|no-pager|priority|boot|dmesg|reverse|output)(?:=.*)?)$/
const SYSTEMCTL_FLAGS = /^(?:-l|-a|-n|-n\d+|--(?:no-pager|all|full|failed|plain|lines=\d+|type=[\w,]+|state=[\w,]+))$/
const DOCKER_FLAGS = /^(?:-[aqns]|-n\d+|--(?:all|quiet|size|no-trunc|tail|tail=\d+|since|since=\S+|no-stream|timestamps))$/

/** Without brackets, `<`, `>`, `|`, `@` and `getline` an awk program cannot start a program, write a file or open another. */
const AWK_PRINTS_RE = /^(?!.*\b(?:getline|ENVIRON|ARGV|PROCINFO)\b)[\p{L}\p{N}_\s{}$"'=:;,+*/%!&.~^\\-]*\{[\p{L}\p{N}_\s{}$"'=:;,+*/%!&.~^\\-]*$/u

/** A server is Linux: what stands in single quotes there is the program and nothing else. */
const AWK_RE = /^awk(?:[ \t]+-F[ \t]*(?:'[^']{1,8}'|"[^"$`\\]{1,8}"|[,:]))?[ \t]+'([^']*)'((?:[ \t]+[\w./~][\w./~-]*)*)$/

function isAwkLook(command: string): boolean {
  const [, program = '', files = ''] = AWK_RE.exec(command) ?? []
  return AWK_PRINTS_RE.test(program) && !files.split(/[ \t]+/).some(isSecretServerPath)
}

const LOOKS: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  ...'cd ls cat head tail wc stat cmp od df du free uptime uname id who w last nproc lscpu lsblk groups arch readlink realpath md5sum sha256sum echo cut'
    .split(' ')
    .map((name) => [name, any] as const),
  // Through a whole folder it would also open the files that hold passwords.
  ['grep', (args) => !args.some((arg) => /^-[a-z]*[rRdf]|^--(?:recursive|dereference|directories|file)/.test(arg))],
  ['nvidia-smi', none],
  ['ps', oneOf('', 'aux', 'auxf', '-aux', '-ef', '-e', '-A', '-eF')],
  ['top', oneOf('-bn1', '-b -n1', '-b -n 1', '-bn 1')],
  ['ss', only(/^-[tulnpaes46r]+$/)],
  ['netstat', only(/^-[tulnpaesr46i]+$/)],
  ['ip', oneOf('a', 'addr', 'addr show', 'r', 'route', 'route show', 'link', 'link show', '-br a', '-br addr')],
  ['sort', only(/^-[bdfgiMhnRrVuk\d,.]+$/)],
  ['uniq', only(/^-[cdui]+$/)],
  ['find', (args) => args.every((arg) => !arg.startsWith('-') || FIND_FLAGS.test(arg))],
  ['systemctl', views('status is-active is-enabled is-failed list-units list-timers list-unit-files', SYSTEMCTL_FLAGS)],
  ['journalctl', (args) => args.every((arg) => !arg.startsWith('-') || JOURNAL_FLAGS.test(arg))],
  ['docker', views('ps images logs version info', DOCKER_FLAGS)]
])

const SECRET_PLACE_RE = /(?:^|\/)(?:shadow-?|gshadow-?|sudoers(?:\.d)?|environ|\.\w*_history|\.my\.cnf)(?:\/|$)/i

/** Reading it would bring a password or a key into the chat. */
export function isSecretServerPath(path: string): boolean {
  return SECRET_PLACE_RE.test(path) || isSensitiveWorkspaceSecretPath(path)
}

/** Whether a line names such a place anywhere; what lets somebody in or is public already is no secret. */
export const namesServerSecret = (line: string): boolean =>
  line.split(/[\s"'=<>|;&()]+/).some((word) => isSecretServerPath(word) && !/(?:authorized_keys|known_hosts|\.pub)$/.test(word))

/** `a | b && c` in its parts; null when a quote is left open. */
function partsOf(command: string): string[] | null {
  const parts: string[] = ['']
  let quote = ''
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    if (quote) {
      quote = ch === quote ? '' : quote
    } else if (ch === "'" || ch === '"') {
      quote = ch
    } else if (ch === ';' || ch === '|' || (ch === '&' && command[i + 1] === '&')) {
      i += command[i + 1] === ch && ch !== ';' ? 1 : 0
      parts.push('')
      continue
    }
    parts[parts.length - 1] += ch
  }
  return quote ? null : parts
}

/** Errors thrown away or put with the output; a redirect into any other place is a change. */
const HARMLESS_REDIRECT_RE = /(?:\s+2>\s?(?:\/dev\/null|&1))+\s*$/

/** Safe Linux `stat` format value (`%s`, `%s %Y %n`, `%s\n`, etc.) with zero expansion or shell syntax. */
const SAFE_STAT_FORMAT_RE = /^['"]?[%a-zA-Z0-9 _.:/\\,()[\]#+-]{1,120}['"]?$/
const STAT_FORMAT_FLAG_RE = /^-(?:c|f)$|^--(?:format|printf)$/

/** Allows Linux `stat` with `-c`/`--format`/`--printf` format specifiers (which contain `%`) on non-secret paths. */
function isStatLook(command: string): boolean {
  if (!/^stat(?:[ \t]+|$)/.test(command) || /[`$<>|;&\r\n]/.test(command)) {
    return false
  }
  const stripped = command.replace(
    /([ \t]+(?:-[cf]|--(?:format|printf))(?:[ \t]+|=))(?:'([^'\r\n]{1,120})'|"([^"$\x60\\\r\n]{1,120})"|([^ \t'"\r\n]{1,120}))/g,
    (full, prefix: string, sq?: string, dq?: string, bare?: string) => {
      const fmt = sq ?? dq ?? bare ?? ''
      if (!SAFE_STAT_FORMAT_RE.test(fmt)) {
        return full
      }
      return `${prefix}fmt`
    }
  )
  const tokens = tokenizeStrictSingleCommand(stripped)?.map(({ text }) => text) ?? []
  if (tokens[0] !== 'stat' || tokens.length < 2) {
    return false
  }
  const rest = tokens.slice(1)
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (STAT_FORMAT_FLAG_RE.test(arg)) {
      if (rest[i + 1] !== 'fmt') {
        return false
      }
      i += 1
      continue
    }
    if (/^--(?:format|printf)=fmt$/.test(arg)) {
      continue
    }
    if (arg.startsWith('-')) {
      if (!/^-(?:L|t|x|f)$|^--(?:dereference|terse|file-system)$/.test(arg)) {
        return false
      }
      continue
    }
    if (isSecretServerPath(arg)) {
      return false
    }
  }
  return true
}

function isLook(part: string): boolean {
  const plain = part.replace(HARMLESS_REDIRECT_RE, '').trim()
  if (isStrictReadOnlyShellCommand(plain) || isAwkLook(plain) || isStatLook(plain)) {
    return true
  }
  const [program, ...rest] = tokenizeStrictSingleCommand(plain)?.map(({ text }) => text) ?? []
  const rule = program === undefined ? undefined : LOOKS.get(program)
  return rule?.(rest) === true && !rest.some(isSecretServerPath)
}

export function isServerLook(command: string): boolean {
  const parts = command.length <= 2_000 ? partsOf(command.trim()) : null
  return parts !== null && parts.every(isLook)
}

/** These also change things, by the word that follows. */
const TWO_SIDED = new Set(['systemctl', 'docker', 'ip', 'journalctl', 'nvidia-smi'])
/** Words of the shell itself, and programs that only look, in whatever way they are written. */
const NO_CHANGE = new Set([
  ...[...LOOKS.keys()].filter((name) => !TWO_SIDED.has(name)),
  ...'if then elif else fi for do done while until [ [[ ] ]] test true false printf pwd whoami hostname date awk which type file diff od tree'.split(' ')
])

/** A look, a change, or a line of looking programs that cannot be read to its end. */
export function serverWorkKind(command: string | undefined): 'look' | 'change' | 'unclear' {
  const line = command?.trim()
  if (!line || isServerLook(line)) {
    return line ? 'look' : 'change'
  }
  const changes = line
    .replace(/'[^']*'/g, 'text')
    .replace(/\d?>+\s*(?:\/dev\/null|&\d)|"/g, ' ')
    .split(/\$\(|<\(|[\x60()\r\n;|&]+/)
    .map((part) => part.replace(/^(?:\s*(?:if|then|elif|else|do|while|until|!)\s)+/, '').trim())
    .some((part) => {
      const program = part.split(/\s/, 1)[0]!
      const isKnown = part === '' || NO_CHANGE.has(program) || /^(?:\w+=|text\b|[$%-])/.test(program)
      return !isKnown || />|\s-(?:delete|exec|ok)/.test(part)
    })
  return changes ? 'change' : 'unclear'
}

/** `echo "exit=$?"`, `printf 'OK\n'`: a printed line and nothing filled in but the last result. */
const PRINTS_TEXT_RE = /^\s*(?:echo|printf)(?:\s+(?:'[^']*'|"(?:[^"$\x60\\]|\$\?)*"|[\w=:.-]+))+\s*$/

/** The plain changes a command makes, for comparing them with the owner's own words; null when there is any other. */
export function plainServerSteps(command: string, startFolder = ''): OwnerServerStep[] | null {
  const steps: OwnerServerStep[] = []
  let folder = startFolder
  for (const part of partsOf(command.trim()) ?? ['']) {
    const [, entered] = /^\s*cd\s+["']?([^\s"']+)["']?\s*$/.exec(part) ?? []
    folder = entered ? posix.resolve('/', entered.startsWith('/') ? entered : posix.join(folder || '/home/me', entered.replace(/^~\/?/, ''))) : folder
    if (part.trim() === '' || isLook(part) || PRINTS_TEXT_RE.test(part)) {
      continue
    }
    const words = tokenizeStrictSingleCommand(part.replace(HARMLESS_REDIRECT_RE, '').trim())?.map(({ text }) => text) ?? []
    const [program = '', ...args] = words[0] === 'sudo' ? words.slice(1) : words
    const written = args.filter((arg) => !/^-(?:-|[afpvn]+)?$/.test(arg))
    const paths = written.map((path) => (folder ? posix.resolve(folder, path) : path))
    // `cp a.csv old/a.csv`: the folder is what makes the difference.
    const [source, target] = written.map((path) => posix.basename(path))
    const names = [source, source === target && paths[1] ? posix.basename(posix.dirname(paths[1])) : target].filter((name) => name !== undefined)
    const isPlain = written.every((path) => !/^-|[*?$~]/.test(path) && !isSecretServerPath(path))
    if (isPlain && (program === 'cp' || program === 'mv') && paths.length === 2) {
      steps.push({ verb: program === 'cp' ? 'copy' : 'move', names, paths })
    } else if (isPlain && program === 'mkdir' && paths.length === 1) {
      steps.push({ verb: 'folder', names, paths })
    } else if (program === 'systemctl' && args.length === 2 && args[0] === 'restart') {
      steps.push({ verb: 'restart', names: [args[1]!.replace(/\.service$/, '')], paths: [] })
    } else {
      return null
    }
  }
  return steps
}
