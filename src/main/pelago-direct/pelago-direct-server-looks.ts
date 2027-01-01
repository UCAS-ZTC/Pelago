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

/** What is installed, by the packet managers' own lists. No further flag: `rpm -qa --pipe sh` starts a program. */
const lists =
  (words: RegExp): Rule =>
  (args) =>
    words.test(args.join(' '))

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
  ['docker', views('ps images logs version info', DOCKER_FLAGS)],
  ['command', lists(/^-[vV](?: \w[\w.+-]*)+$/)],
  ['which', lists(/^(?:-a )?\w[\w.+-]*(?: \w[\w.+-]*)*$/)],
  ['crontab', oneOf('-l')],
  ['dpkg', lists(/^(?:-l|--list|-s|-L)(?: [\w*][\w.+:*-]*)*$/)],
  ['apt', lists(/^list(?: --(?:installed|upgradable))*(?: [\w*][\w.+*-]*)*$/)],
  ['rpm', lists(/^-q[ail]*(?: [\w*][\w.+*-]*)*$/)]
])
/** Programs of the system itself may be called by their full path; any other path is somebody's own program. */
const SYSTEM_PROGRAM_RE = /^\/(?:usr\/)?s?bin\/(?=[a-z])/
/** `~` is the home folder of the account, wherever that is. */
const HOME_RE = /(?<=[ \t])~(?=[ \t/]|$)/g
/** `tar --version`: a well-known program only tells which one it is. */
const TELLS_VERSION_RE =
  /^(?:tar|gzip|unzip|zip|curl|wget|git|node|npm|pnpm|yarn|bun|deno|python[\d.]*|pip3?|php|ruby|perl|java|go|cargo|rustc|gcc|make|cmake|docker|nginx|caddy|apache2|httpd|psql|mysql|sqlite3|redis-server|openssl|bash|ffmpeg|rsync|systemctl) --version$/

/** `printenv`, `env`, `export -p`: every password a program was given stands in there. */
const SHOWS_SETTINGS_RE =
  /(?:^|[;|&({\x60\n])\s*(?:sudo\s+)?(?:\/(?:usr\/)?bin\/)?(?:printenv\b|(?:env|set|export|declare\s+-\w+|export\s+-p)\s*(?=$|[;|&)>\x60\n]))/

const SECRET_PLACE_RE = /(?:^|\/)(?:shadow-?|gshadow-?|sudoers(?:\.d)?|environ|\.\w*_history|\.my\.cnf|my\.cnf|debian\.cnf)(?:\/|$)/i

/** Reading it would bring a password or a key into the chat. */
export function isSecretServerPath(path: string): boolean {
  return SECRET_PLACE_RE.test(path) || isSensitiveWorkspaceSecretPath(path)
}

/** Whether a line names such a place anywhere; what lets somebody in or is public already is no secret. */
export const namesServerSecret = (line: string): boolean =>
  SHOWS_SETTINGS_RE.test(line.replace(/'[^']*'|"[^"$\x60]*"/g, 'text')) ||
  line.split(/[\s"'=<>|;&()]+/).some((word) => isSecretServerPath(word) && !/(?:authorized_keys|known_hosts|\.pub)$/.test(word))

/** `a | b && (c; d)` and lines below each other in their parts, without the brackets that only hold parts together;
 *  null when a quote or a bracket is left open. */
function partsOf(written: string): string[] | null {
  // `ls;` ends like `ls`.
  const command = written.replace(/(?<=[^;&|\s])\s*;\s*$/, '')
  const parts: string[] = ['']
  let quote = ''
  let open = 0
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    const isStart = parts.at(-1)!.trim() === ''
    if (quote) {
      quote = ch === quote ? '' : quote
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

/** `echo "exit=$?"`, `printf 'OK\n'`: a printed line and nothing filled in but the last result. */
const PRINTS_TEXT_RE = /^[ \t]*(?:echo|printf)(?:[ \t]+(?:'[^']*'|"(?:[^"$\x60\\]|\$\?)*"|[\w=:.-]+))+[ \t]*$/

function isLook(part: string): boolean {
  const plain = part
    .replace(HARMLESS_REDIRECT_RE, '')
    .trim()
    .replace(SYSTEM_PROGRAM_RE, '')
    .replace(HOME_RE, '/home/me')
  if (
    isStrictReadOnlyShellCommand(plain) ||
    isAwkLook(plain) ||
    isStatLook(plain) ||
    PRINTS_TEXT_RE.test(plain) ||
    TELLS_VERSION_RE.test(plain)
  ) {
    return true
  }
  const [program, ...rest] = tokenizeStrictSingleCommand(plain)?.map(({ text }) => text) ?? []
  const rule = program === undefined ? undefined : LOOKS.get(program)
  return rule?.(rest) === true && !rest.some(isSecretServerPath)
}

const MAX_LOOK_LENGTH = 2_000

export function isServerLook(command: string): boolean {
  const parts = command.length <= MAX_LOOK_LENGTH ? partsOf(command.trim()) : null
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
    'install rsync scp tar unzip zip gzip gunzip patch git npm npx pnpm yarn bun deno pip pip3 python python3 node bash sh zsh ' +
    'perl ruby php java go cargo make cmake apt-get dnf yum apk snap service docker-compose podman kubectl pm2 kill pkill ' +
    'killall reboot shutdown poweroff halt useradd userdel usermod adduser passwd mount umount mkfs iptables ufw firewall-cmd ' +
    'nginx caddy certbot psql mysql sqlite3 redis-cli nohup screen tmux sysctl timedatectl hostnamectl swapon swapoff'
  ).split(' ')
)

/** Whether it may do everything is no change, and no question for the owner. */
const PROBES_RIGHTS_RE = /^sudo(?:\s+-\w+)*(?:\s+(?:true|id|whoami))?$/

/** What is started, without `sudo` and its flags, and without the folder of a program of the system. */
const startedBy = (part: string): string =>
  part.replace(/^sudo(?:\s+-\w+)*\s+/, '').replace(SYSTEM_PROGRAM_RE, '').split(/\s/, 1)[0]!

/** A look; a change; or a line that cannot be read to its end, or that has something in it beside the looks of which
 *  nobody can tell what it does. What stands alone is put to the owner as it is. */
export function serverWorkKind(command: string | undefined): 'look' | 'change' | 'unclear' {
  const line = command?.trim()
  if (!line || isServerLook(line)) {
    return line ? 'look' : 'change'
  }
  const pieces = line
    .replace(/'[^']*'/g, 'text')
    .replace(/\d?>+\s*(?:\/dev\/null|&\d)|"/g, ' ')
    .split(/\$\(|<\(|[\x60()\r\n;|&]+/)
    .map((part) => part.replace(/^(?:\s*(?:if|then|elif|else|do|while|until|!)\s)+/, '').trim())
    .filter((part) => part !== '' && !isLook(part))
  const isChange = pieces.some(
    (part) =>
      CHANGES.has(startedBy(part)) ||
      />|\s-(?:delete|exec|ok)/.test(part) ||
      /^(?:sudo\s+)?sed\s(?:.*\s)?(?:-\w*i|--in-place)/.test(part)
  )
  const isProbe = pieces.length > 0 && pieces.every((part) => PROBES_RIGHTS_RE.test(part))
  const isUnknown = !isProbe && pieces.some(
    (part) => !NO_CHANGE.has(part.split(/\s/, 1)[0]!) && !/^(?:\w+=|text\b|[$%-])/.test(part)
  )
  return isChange || (isUnknown && unplainServerPart(line) === null) ? 'change' : 'unclear'
}

/** The plain changes a command makes, for comparing them with the owner's own words; null when there is any other. */
export function plainServerSteps(command: string, startFolder = ''): OwnerServerStep[] | null {
  const steps: OwnerServerStep[] = []
  // A folder entered inside brackets is left again behind them.
  if (/[()]/.test(command.replace(/'[^']*'|"[^"]*"/g, ''))) {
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
    } else if (program === 'systemctl' && args.length === 2 && args[0] === 'restart') {
      steps.push({ verb: 'restart', names: [args[1]!.replace(/\.service$/, '')], paths: [] })
    } else {
      return null
    }
  }
  return steps
}
