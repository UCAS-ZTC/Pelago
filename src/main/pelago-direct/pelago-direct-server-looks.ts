// Commands that only look at a server. Only what is listed here counts; anything else is a change.
import { posix } from 'node:path'
import type { OwnerServerStep } from '../bots/pelago-org/pelago-owner-said-so-server'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { isLookingCommand, isSecretServerPath, LOOKS } from './pelago-direct-server-look-programs'

export { isSecretServerPath }

/** Programs of the system itself may be called by their full path; any other path is somebody's own program. */
const SYSTEM_PROGRAM_RE = /^\/(?:usr\/)?s?bin\/(?=[a-z])/
/** `~` is the home folder of the account, wherever that is. */
const HOME_RE = /(?<=[ \t])~(?=[ \t/]|$)/g
/** `printenv`, `env`, `export -p`: every password a program was given stands in there. */
const SHOWS_SETTINGS_RE =
  /(?:^|[;|&({\x60\n])\s*(?:sudo\s+)?(?:\/(?:usr\/)?bin\/)?(?:printenv\b|(?:env|set|export|declare\s+-\w+|export\s+-p)\s*(?=$|[;|&)>\x60\n]))/

/** Whether a line names such a place anywhere; what lets somebody in or is public already is no secret. */
export const namesServerSecret = (line: string): boolean =>
  SHOWS_SETTINGS_RE.test(line.replace(/'[^']*'|"[^"$\x60]*"/g, 'text')) ||
  line.split(/[\s"'=<>|;&()]+/).some((word) => isSecretServerPath(word) && !/(?:authorized_keys|known_hosts|\.pub)$/.test(word))

/** `a | b && (c; d)` and lines below each other in their parts, without the brackets that only hold parts together;
 *  null when a quote or a bracket is left open. */
function partsOf(written: string): string[] | null {
  // `ls;` ends like `ls`.
  const command = written.replace(/(?<=[^;&|\s\\])\s*;\s*$/, '')
  const parts: string[] = ['']
  let quote = ''
  let open = 0
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    const isStart = parts.at(-1)!.trim() === ''
    if (quote) {
      quote = ch === quote ? '' : quote
    } else if (ch === '\\' && (command[i + 1] === ';' || command[i + 1] === '\\')) {
      // `\;` ends what `find` starts and not the command.
      parts[parts.length - 1] += `${ch}${command[i + 1]!}`
      i += 1
      continue
    } else if (ch === "'" || ch === '"') {
      quote = ch
    } else if (ch === '(' && isStart) {
      open += 1
      continue
    } else if (ch === ')' && open > 0 && !isStart) {
      const [after] = AFTER_BRACKET_RE.exec(command.slice(i + 1)) ?? []
      if (after === undefined) {
        return null
      }
      open -= 1
      i += after.length
      continue
    } else if (ch === ';' || ch === '|' || ch === '\n' || (ch === '&' && command[i + 1] === '&')) {
      i += command[i + 1] === ch && ch !== ';' && ch !== '\n' ? 1 : 0
      i += /^\s*/.exec(command.slice(i + 1))![0].length
      parts.push('')
      continue
    }
    parts[parts.length - 1] += ch
  }
  return quote || open > 0 ? null : parts
}

/** After `)` comes the next part, or nothing but where the errors go. */
const AFTER_BRACKET_RE = /^(?:[ \t]+2>[ \t]?(?:\/dev\/null|&1))*[ \t]*(?=$|[;|)\n]|&&)/

/** Errors thrown away or put with the output; a redirect into any other place is a change. */
const HARMLESS_REDIRECT_RE = /(?:\s+2>\s?(?:\/dev\/null|&1))+\s*$/

function isLook(part: string): boolean {
  const plain = part
    .replace(HARMLESS_REDIRECT_RE, '')
    .trim()
    .replace(SYSTEM_PROGRAM_RE, '')
    .replace(HOME_RE, '/home/me')
  return isStrictReadOnlyShellCommand(plain) || isLookingCommand(plain)
}

const MAX_LOOK_LENGTH = 2_000

const LONGEST_LOOP = 50
const LOOP_RE =
  /(?<=^|[;\n&|]\s*)for[ \t]+(\w+)[ \t]+in((?:[ \t]+[\w./:@+-]+)+)[ \t]*[;\n]\s*do\s+((?:(?!\bfor\b|\bdone\b)[\s\S])+?)\s*[;\n]\s*done(?=\s*(?:$|[;\n|)]|&&|2>))/g

/** `for f in a b; do wc -l $f; done` is `wc -l a; wc -l b`. In single quotes a name is not filled in, so such a loop, and
 *  one that sets or changes its name inside, stays as it is and is no look. */
function unrolled(command: string): string {
  return command.replace(LOOP_RE, (loop, name: string, list: string, body: string) => {
    const words = list.trim().split(/[ \t]+/)
    const named = new RegExp(`\\$(?:\\{${name}\\}|${name}(?!\\w))`, 'g')
    return words.length > LONGEST_LOOP || (body.match(/'[^']*'/g) ?? []).some((text) => text.includes('$'))
      ? loop
      : words.map((word) => body.replace(named, word)).join('; ')
  })
}

export function isServerLook(command: string): boolean {
  const parts = command.length <= MAX_LOOK_LENGTH ? partsOf(unrolled(command.trim())) : null
  return parts !== null && parts.every(isLook)
}

/** The first part of a line that is no plain look, while another part is one; null when all or none of them are. */
export function unplainServerPart(command: string): string | null {
  const parts = partsOf(command.trim()) ?? []
  return parts.some((part) => part.trim() !== '' && isLook(part)) ? (parts.find((part) => !isLook(part))?.trim() ?? null) : null
}

/** Words of the shell itself, and programs that only look, in whatever way they are written. */
const NO_CHANGE = new Set([
  ...LOOKS.keys(),
  ...'if then elif else fi for do done while until [ [[ ] ]] test true false printf pwd whoami hostname date awk type file diff od tree'.split(' ')
])
/** These change something, by their name or by the word that follows. */
const CHANGES = new Set(
  (
    'systemctl docker ip journalctl nvidia-smi crontab apt dpkg rpm cp mv rm mkdir rmdir touch tee ln chmod chown chgrp dd truncate ' +
    'install rsync scp zip patch git npm npx pnpm yarn bun deno pip pip3 python python3 node bash sh zsh ' +
    'perl ruby php java go cargo make cmake apt-get dnf yum apk snap service docker-compose podman kubectl pm2 kill pkill ' +
    'killall reboot shutdown poweroff halt useradd userdel usermod adduser passwd mount umount mkfs iptables ufw firewall-cmd ' +
    'nginx caddy certbot psql mysql sqlite3 redis-cli nohup screen tmux sysctl timedatectl hostnamectl swapon swapoff'
  ).split(' ')
)

/** Whether it may do everything is no change, and no question for the owner. */
const PROBES_RIGHTS_RE = /^sudo(?:\s+-\w+)*(?:\s+(?:true|id|whoami))?$/

/** What is started, without `sudo` and its flags, and without the folder of a program of the system. */
const startedBy = (part: string): string =>
  part.replace(/^sudo(?:\s+-\w+)*\s+/, '').replace(SYSTEM_PROGRAM_RE, '').replace(/^busybox\s+/, '')

/** Programs for archives and files that both look and change: what makes it plainly a change. In any other form of them
 *  that is no look nobody can tell, and the employee is told so instead of the owner being asked. */
const CHANGES_WITH: ReadonlyMap<string, RegExp> = new Map([
  ['tar', /^tar\s+(?:-?(?![a-zA-Z]*O)[a-zA-Z]*[cruAx]|.*\s-(?![a-zA-Z]*O)[a-zA-Z]*[cruAx][a-zA-Z]*(?=\s|$)|.*--(?:create|extract|get|append|update|delete|concatenate)\b)/],
  ['unzip', /^unzip\s+(?!-)|\s-\w*[donq]/],
  ['gzip', /^gzip\s+(?!-\w*[tlc])/],
  ['gunzip', /^gunzip\s+(?!-\w*[tlc])/],
  ['sed', /^sed\s(?:.*\s)?(?:-\w*i|--in-place)/],
  ['find', /\s-(?:delete|exec|ok)/],
  ['sort', /\s(?:-\w*o|--output)/]
])

function isPlainChange(part: string): boolean {
  const started = startedBy(part)
  const program = started.split(/\s/, 1)[0]!
  const withWords = CHANGES_WITH.get(program)
  return part.includes('>') || (withWords ? withWords.test(started) : CHANGES.has(program))
}

const isKnownProgram = (program: string): boolean => NO_CHANGE.has(program) || CHANGES_WITH.has(program) || program === 'busybox'

/** A look; a change; or a line that cannot be read to its end, or that has something in it beside the looks of which
 *  nobody can tell what it does. What stands alone is put to the owner as it is. */
export function serverWorkKind(command: string | undefined): 'look' | 'change' | 'unclear' {
  const line = command?.trim()
  if (!line || isServerLook(line)) {
    return line ? 'look' : 'change'
  }
  const pieces = unrolled(line)
    .replace(/'[^']*'/g, 'text')
    .replace(/\d?>+\s*(?:\/dev\/null|&\d)|"/g, ' ')
    .split(/\$\(|<\(|[\x60()\r\n;|&]+/)
    .map((part) => part.replace(/^(?:\s*(?:if|then|elif|else|do|while|until|!)\s)+/, '').trim())
    .filter((part) => part !== '' && !isLook(part))
  const isProbe = pieces.length > 0 && pieces.every((part) => PROBES_RIGHTS_RE.test(part))
  const isUnknown = !isProbe && pieces.some(
    (part) => !isKnownProgram(part.split(/\s/, 1)[0]!) && !/^(?:\w+=|text\b|[$%-])/.test(part)
  )
  return pieces.some(isPlainChange) || (isUnknown && unplainServerPart(line) === null) ? 'change' : 'unclear'
}

/** The plain changes a command makes, for comparing them with the owner's own words; null when there is any other. */
export function plainServerSteps(command: string, startFolder = ''): OwnerServerStep[] | null {
  const steps: OwnerServerStep[] = []
  // A folder entered inside brackets is left again behind them.
  if (/\([\s\S]*\bcd\b/.test(command.replace(/'[^']*'|"[^"]*"/g, ''))) {
    return null
  }
  let folder = startFolder
  for (const part of partsOf(command.trim()) ?? ['']) {
    const [, entered] = /^\s*cd\s+["']?([^\s"']+)["']?\s*$/.exec(part) ?? []
    folder = entered ? posix.resolve('/', entered.startsWith('/') ? entered : posix.join(folder || '/home/me', entered.replace(/^~\/?/, ''))) : folder
    if (part.trim() === '' || isLook(part)) {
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
    } else if (isPlain && program === 'rm' && paths.length > 0) {
      steps.push(...paths.map((path) => ({ verb: 'delete' as const, names: [posix.basename(path)], paths: [path] })))
    } else if (program === 'systemctl' && args.length === 2 && args[0] === 'restart') {
      steps.push({ verb: 'restart', names: [args[1]!.replace(/\.service$/, '')], paths: [] })
    } else {
      return null
    }
  }
  return steps
}
