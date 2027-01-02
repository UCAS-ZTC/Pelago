// The programs that only look at a server, each with the words behind it that it takes for that. What is not listed here,
// down to the single flag, is no look: `rpm -qa --pipe sh` and `tar -tf x --checkpoint-action=exec=sh` start a program.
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
  /^-(?:name|iname|path|type|maxdepth|mindepth|size|mtime|mmin|newer|user|group|perm|empty|ls|print|print0|printf|prune|regex|iregex|xdev|mount|readable|newermt|not|a|o|\d+[a-zA-Z]?)$/
const JOURNAL_FLAGS =
  /^(?:-[unpbkrexo]|-n\d+|--(?:unit|lines|since|until|no-pager|priority|boot|dmesg|reverse|output)(?:=.*)?)$/
const SYSTEMCTL_FLAGS = /^(?:-l|-a|-n|-n\d+|--(?:no-pager|all|full|failed|plain|lines=\d+|type=[\w,]+|state=[\w,]+))$/
const DOCKER_FLAGS = /^(?:-[aqns]|-n\d+|--(?:all|quiet|size|no-trunc|tail|tail=\d+|since|since=\S+|no-stream|timestamps))$/

const SECRET_PLACE_RE = /(?:^|\/)(?:shadow-?|gshadow-?|sudoers(?:\.d)?|environ|\.\w*_history|\.my\.cnf|my\.cnf|debian\.cnf)(?:\/|$)/i

/** Reading it would bring a password or a key into the chat. */
export function isSecretServerPath(path: string): boolean {
  return SECRET_PLACE_RE.test(path) || isSensitiveWorkspaceSecretPath(path)
}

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

/** No `-r`: it would show what stands in every file of a folder, the secret ones too. */
const DIFF_FLAG_RE = /^(?:-[qsuNyBbwEiaTt]+|-U\d+|--(?:brief|side-by-side|unified|report-identical-files|ignore-all-space|ignore-case))$/

/** `-tzf a.tgz`, `tvf a.tar`, `-xzO -f a.tgz ./b.csv`: the list of an archive, or named files of it printed. Nothing is
 *  unpacked, and a name with a colon would be another computer, which tar reaches by starting `rsh`. */
function isTarLook(args: readonly string[]): boolean {
  let letters = ''
  const named: string[] = []
  let archives = 0
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    const bundle = (i === 0 ? /^-?([a-zA-Z]+)$/ : /^-([a-zA-Z]+)$/).exec(arg)?.[1]
    if (bundle === undefined) {
      if (arg.startsWith('-')) {
        return false
      }
      named.push(arg)
      continue
    }
    letters += bundle
    if (bundle.includes('f')) {
      i += 1
      archives += 1
      if (!bundle.endsWith('f') || !args[i] || /^-|:/.test(args[i]!)) {
        return false
      }
    }
  }
  const isList = /^[tzjJvf]+$/.test(letters) && letters.includes('t')
  const isPrinted = /^[xOzjJvf]+$/.test(letters) && letters.includes('x') && letters.includes('O') && named.length > 0
  return archives === 1 && (isList || isPrinted)
}

/** `sed -n '5,9p' a`, `sed "s|-|x|"`: lines picked out or words replaced on the way; the letters `e`, `w` and `r` of its
 *  own language start programs and open files, so nothing but these two forms counts. */
const SED_RE =
  /^sed(?:[ \t]+-[nEr]+)*[ \t]+(['"])(?:\d+(?:,(?:\d+|\$))?p|s([|/#,])(?:(?!\1|\2)[^\\\n$\x60])*\2(?:(?!\1|\2)[^\\\n$\x60])*\2[gIp\d]*)\1((?:[ \t]+[\w./~][\w./~-]*)*)$/

const isSedLook = (command: string): boolean => {
  const [, , , files] = SED_RE.exec(command) ?? []
  return files !== undefined && !files.split(/[ \t]+/).some(isSecretServerPath)
}

/** Each program with the words it may have. */
export const LOOKS: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  ...'true false cd ls cat head tail wc stat cmp od sha1sum cksum df du free uptime uname id who w last nproc lscpu lsblk groups arch readlink realpath md5sum sha256sum echo cut'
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
  ['tar', isTarLook],
  ['unzip', lists(/^-[ltvZ1]+ (?!-)\S+$/)],
  ['gzip', lists(/^-v?[tl]v?(?: (?!-)\S+)+$/)],
  // Written out in this way a password would pass the filter that takes saved ones out of an answer, so only for files
  // that nobody reads as text anyway.
  ['base64', lists(/^(?:-w ?\d+ |--wrap=\d+ )?(?!-)\S+\.(?:png|jpe?g|gif|webp|ico|pdf|docx|xlsx|pptx|mp3|mp4|wav|woff2?)$/i)],
  ['diff', (args) => args.every((arg) => !arg.startsWith('-') || DIFF_FLAG_RE.test(arg)) && args.length > 1],
  ['sleep', lists(/^(?:[1-9]\d?|1\d\d|[1-5]m)$/)],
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
/** `tar --version`: a well-known program only tells which one it is. */
const TELLS_VERSION_RE =
  /^(?:tar|gzip|unzip|zip|curl|wget|git|node|npm|pnpm|yarn|bun|deno|python[\d.]*|pip3?|php|ruby|perl|java|go|cargo|rustc|gcc|make|cmake|docker|nginx|caddy|apache2|httpd|psql|mysql|sqlite3|redis-server|openssl|bash|ffmpeg|rsync|systemctl) --version$/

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

/** These tell only how big, how old or how equal files are, so any name will do. */
const TELLS_ABOUT_FILES = new Set(['ls', 'stat', 'du', 'wc', 'md5sum', 'sha1sum', 'sha256sum', 'cksum'])
const SHOWS_FILES = new Set(['cat', 'head', 'tail', 'grep', 'cut'])
/** `*.csv` in the last part of a path; a star alone may be the file with the keys. */
const STAR_RE = /^(?:[\w.~-]*\/)*[\w.-]*\*[\w.-]*$/
const PLAIN_STAR_RE = /^(?:[\w.~-]*\/)*[\w.-]*\*[\w-]*\.(?:csv|tsv|txt|md|log|html)$/
/** The splitter takes no star, so a letter stands for it meanwhile. */
const STAR = '\uE010'

/** The words of a command, with a star where it was written outside of quotes and may stand. */
function wordsOf(command: string): string[] | null {
  const words = command.split(/[ \t]+/).some((word) => word.includes('*') && !/^['"]/.test(word))
    ? command.replace(/(?<=^|[ \t])[^ \t'"]*\*[^ \t'"]*(?=$|[ \t])/g, (word) => word.replaceAll('*', STAR))
    : command
  const read = tokenizeStrictSingleCommand(words)?.map(({ text }) => text)
  if (!read) {
    return null
  }
  const [program = '', ...rest] = read
  const starred = rest.filter((word) => word.includes(STAR)).map((word) => word.replaceAll(STAR, '*'))
  const allowed = TELLS_ABOUT_FILES.has(program) ? STAR_RE : SHOWS_FILES.has(program) ? PLAIN_STAR_RE : null
  return starred.every((word) => allowed?.test(word)) ? read.map((word) => word.replaceAll(STAR, '*')) : null
}

/** `-exec wc -l {} \;`: started for each file, and only tells how big, how old, how equal or of what kind it is. */
const FIND_TELLS_RE =
  /(?<=[ \t])-exec[ \t]+(?:(?:wc|ls|stat|du|md5sum|sha1sum|sha256sum|cksum)(?:[ \t]+-[a-zA-Z]+)*|file(?:[ \t]+-[bi]+)*)[ \t]+(?:\{\}|'\{\}'|"\{\}")[ \t]+(?:\\;|';'|";"|\+)(?=[ \t]|$)/g

/** `\( -name a -o -name b \)` and `-printf '%p\n'` change nothing of what `find` does. */
const withoutFindSigns = (command: string): string =>
  /^find[ \t]/.test(command)
    ? command
        .replace(FIND_TELLS_RE, '-a')
        .replace(/(?<=[ \t])(?:\\[()]|'[()]'|"[()]")(?=[ \t]|$)/g, '-a')
        .replace(/(?<=[ \t])(?:\\?!|'!')(?=[ \t])/g, '-not')
        .replace(/(?<=[ \t]-printf[ \t]+)(?:'[\w%.:,;\\ \t@/|=-]*'|"[\w%.:,; \t@/|=-]*(?:\\[nt][\w%.:,; \t@/|=-]*)*")(?=[ \t]|$)/g, 'text')
    : command

/** Whether this one command, without redirects, only looks. */
export function isLookingCommand(command: string): boolean {
  if (isAwkLook(command) || isStatLook(command) || isSedLook(command) || PRINTS_TEXT_RE.test(command) || TELLS_VERSION_RE.test(command)) {
    return true
  }
  const words = wordsOf(withoutFindSigns(command)) ?? []
  // Its applets are the same programs with fewer flags.
  const [program, ...rest] = words[0] === 'busybox' ? words.slice(1) : words
  const rule = program === undefined ? undefined : LOOKS.get(program)
  return rule?.(rest) === true && !rest.some(isSecretServerPath)
}
