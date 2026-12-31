// Three-way program classification for ordinary work:
// 1. Pure data/OS tools (explicit allowlist, minus code-execution flags) -> clean
// 2. Inspectable scripts/inline code and package/make runners -> inspected before deciding
// 3. Everything else (unknown tools, local binaries, perl/ruby/php/java/Rscript/lua, cargo/go/pytest/vitest/npx, vim/less) -> opaque
import { posix } from 'node:path'
import type { ShellCommand } from './pelago-direct-command-words'
import {
  type DirectReadScope,
  allLookFolders,
  isEmployeeHome,
  isProtectedPlace
} from './pelago-direct-plain-read'
import { resolveContainedPath } from './pelago-direct-script-io'

export type OrdinaryProgramClass =
  | 'pure'
  | 'inspectable'
  | 'package_runner'
  | 'make_runner'
  | 'opaque'
  | 'sensitive'

/** Pure data/filesystem/text/archive/media utilities that do not execute code from elsewhere (unless given code-exec flags). */
const PURE_DATA_TOOLS = new Set([
  'ls', 'dir', 'gci', 'get-childitem', 'cat', 'type', 'gc', 'get-content', 'head', 'tail', 'wc',
  'sort', 'uniq', 'cut', 'tr', 'paste', 'join', 'comm', 'fold', 'fmt', 'nl', 'rev', 'tac',
  'tee', 'tee-object', 'echo', 'printf', 'write-output', 'write-host', 'mkdir', 'md', 'new-item', 'ni',
  'touch', 'cp', 'copy', 'copy-item', 'mv', 'move', 'move-item', 'ren', 'rename-item', 'rni',
  'pwd', 'gl', 'get-location', 'cd', 'chdir', 'pushd', 'popd', 'sl', 'set-location', 'push-location', 'pop-location',
  'stat', 'file', 'basename', 'dirname', 'realpath', 'readlink', 'test', '[', '[[', 'true', 'false',
  'expr', 'seq', 'date', 'get-date', 'whoami', 'hostname', 'uname', 'id', 'which', 'where', 'get-command',
  'get-item', 'gi', 'test-path', 'get-filehash', 'measure-object', 'select-object', 'sort-object', 'where-object', 'group-object',
  'format-table', 'format-list', 'out-string', 'out-file', 'set-content', 'sc', 'add-content', 'ac', 'out-null',
  'format-hex', 'convertfrom-json', 'convertto-json', 'convertfrom-csv', 'convertto-csv', 'join-path', 'split-path',
  'sleep', 'start-sleep', 'diff', 'cmp', 'patch', 'column', 'iconv', 'dos2unix', 'unix2dos',
  'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'cksum', 'strings', 'od', 'hexdump', 'xxd', 'tree', 'df', 'du',
  'grep', 'egrep', 'fgrep', 'rg', 'findstr', 'select-string', 'sls', 'jq', 'yq',
  'zip', 'unzip', 'gzip', 'gunzip', 'bzip2', 'bunzip2', 'xz', 'unxz', 'zstd', '7z', '7za',
  'ffmpeg', 'ffprobe', 'convert', 'magick', 'pdftotext', 'pdfinfo', 'soffice', 'libreoffice', 'exiftool', 'sox', 'dot'
])

/** Stdlib Python modules safe to invoke via `python -m <mod>` as pure data utilities. */
export const PURE_PYTHON_STDLIB_CLI_MODULES = new Set([
  'json', 'json.tool', 'zipfile', 'tarfile', 'gzip', 'calendar', 'csv', 'difflib',
  'tokenize', 'ast', 'py_compile', 'compileall', 'platform', 'sysconfig', 'site',
  'tabnanny', 'unicodedata', 'uuid', 'math'
])

/** These open an address given as an argument: they fetch from it or stream to it. */
const OPENS_ADDRESSES = new Set([
  'ffmpeg', 'ffprobe', 'convert', 'magick', 'pandoc', 'soffice', 'libreoffice', 'sox', 'exiftool'
])
const ADDRESS_RE = /(?:^|[=:|'"])(?!file:)[a-z][a-z0-9+.-]*:\/\//i

const INSPECTABLE_RUNNERS_RE = /^(?:python[\d.]*|py|node|deno|tsx|ts-node|powershell|pwsh|sh|bash|zsh|dash|ksh|fish|source|\.|cmd)$/
const PACKAGE_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const MAKE_RUNNERS = new Set(['make', 'gmake', 'nmake', 'just'])
const PIP_READONLY_SUBS = new Set(['list', 'freeze', 'show', 'check', '--version', '-v', '--help', '-h'])
const NPM_READONLY_SUBS = new Set(['ls', 'list', 'll', 'la', 'view', 'info', 'show', 'why', 'explain', 'outdated', 'root', 'prefix', 'bin', '--version', '-v', '--help', '-h'])

const SQLITE_DB_EXT_RE = /\.(?:db|sqlite|sqlite3)$/i
const SQLITE_SENSITIVE_NAME_RE = /(?:^|\/)(?:pelago|orca|bot-tool|model-fabric|vault|secret|credential|auth|cookie|login|history|key|token|passwd|password)/i
/** Commands of its shell that only show the database, or how it is shown. Any other opens, writes or starts something. */
const SQLITE_SHOWS_RE =
  /^\.(?:changes|databases|dbinfo|dump|echo|eqp|exit|explain|fullschema|headers?|help|indexes|indices|mode|nullvalue|print|quit|schema|separator|sha3sum|show|stats|tables|timeout|timer|version|width)(?=\s|$)[^|]*$/i
/** SQL that reads, writes or loads another file than the database that is named. */
const SQLITE_OTHER_FILE_RE =
  /\b(?:readfile|writefile|edit|fsdir|lsmode|zipfile|sqlar_\w+|load_extension|fts3_tokenizer)["'`\]]?\s*\(|\b(?:from|join|into)\s+["'`[]?(?:fsdir|zipfile)\b|\battach\b|\bvacuum\b[^;]*\binto\b|\busing\s+["'`[]?(?:csv|zipfile|fileio)\b|\b(?:writable_schema|temp_store_directory|data_store_directory)\b/i
const SQLITE_VALUE_FLAG_RE = /^--?(?:cmd|separator|newline|nullvalue|mmap|maxsize|lookaside|pagecache|heap|escape)$/
/** `-A` packs and unpacks files, `-init` reads commands from one. */
const SQLITE_FLAG_RE = /^--?(?:init|A\w*|archive|vfs\w*|zip)$/

/** True when `rawPath` is an ordinary employee workspace database queried by `sqlite3` (not a Pelago/system/secret DB). */
export function isOwnOrdinarySqliteDbArg(
  program: string,
  rawPath: string,
  curDir: string,
  scope: DirectReadScope
): boolean {
  if (program !== 'sqlite3' || scope.actsForOwner === false || !scope.launchDirectory || !isEmployeeHome(scope.launchDirectory)) {
    return false
  }
  const trimmed = rawPath.trim()
  if (!trimmed || !SQLITE_DB_EXT_RE.test(trimmed)) { return false }
  const home = posix.normalize(scope.launchDirectory.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const resolved = resolveContainedPath(trimmed, curDir || home, [home])
  if (!resolved || resolved.toLowerCase() === home.toLowerCase()) { return false }
  const rel = resolved.slice(home.length + 1)
  if (!rel || rel.split('/').some((seg) => seg.startsWith('.'))) { return false }
  return !SQLITE_SENSITIVE_NAME_RE.test(rel)
}

export const isOrdinaryDatabaseName = (name: string): boolean =>
  SQLITE_DB_EXT_RE.test(name) && !SQLITE_SENSITIVE_NAME_RE.test(name)

/** The same kind of database in a folder of somebody else that the employee may look into, such as a project. */
export function isOrdinaryDatabaseElsewhere(path: string, folders: readonly string[]): boolean {
  const place = posix.normalize(path.trim().replaceAll('\\', '/'))
  const folder = folders.find((dir) => place.toLowerCase().startsWith(`${dir.toLowerCase().replace(/\/+$/, '')}/`))
  const rel = folder === undefined ? '' : place.slice(folder.replace(/\/+$/, '').length + 1)
  return isOrdinaryDatabaseName(rel) && !rel.split('/').some((seg) => seg.startsWith('.'))
}

export function sqliteNeedsAnswer(args: readonly string[]): boolean {
  const named = args.filter((arg, i) => !arg.startsWith('-') && !SQLITE_VALUE_FLAG_RE.test(args[i - 1] ?? ''))
  if (named.length < 2 && !args.some((arg) => /^--?(?:version|help)$/.test(arg))) {
    // What it does comes through a pipe or from a file, where nobody sees it.
    return true
  }
  // A comment between a name and its bracket changes nothing for the database.
  const plain = args.map((arg) => arg.replace(/\/\*[\s\S]*?\*\/|--[^\r\n]*/g, (gap) => (/^--?\w+$/.test(arg) ? gap : ' ')))
  return plain.some(
    (arg) =>
      SQLITE_FLAG_RE.test(arg) ||
      SQLITE_OTHER_FILE_RE.test(arg) ||
      arg.split(/[\r\n;]/).some((part) => /^\.[a-z]/i.test(part.trim()) && !SQLITE_SHOWS_RE.test(part.trim()))
  )
}

export function tarNeedsAnswer(args: readonly string[]): boolean {
  return args.some((a) =>
    /^--(?:checkpoint-action|to-command|use-compress-program|rsh-command|rmt-command)(?:=|$)/i.test(a) ||
    a === '-I' ||
    /^-I.+/.test(a)
  )
}

export function awkNeedsAnswer(args: readonly string[]): boolean {
  return args.some((a) =>
    /\bsystem\s*\(/i.test(a) ||
    /\|&/.test(a) ||
    /\bgetline\b[^;\r\n]*\||["']\s*\|\s*getline\b/i.test(a) ||
    /\|\s*["'][^"']+["']/.test(a)
  )
}

function sedExprHasExec(expr: string): boolean {
  // Catch GNU sed `s/.../.../e` flag and standalone `e` command (e.g. `1e id`, `/x/e`, `;e`).
  if (/(?:^|[;\n{}/$0-9,])\s*e(?:\s|$|;)/.test(expr)) { return true }
  const sub = /\bs([^A-Za-z0-9\s])(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1([a-zA-Z0-9]*)/g
  let m: RegExpExecArray | null
  while ((m = sub.exec(expr)) !== null) {
    if (m[2]!.includes('e')) { return true }
  }
  return false
}

export function sedNeedsAnswer(args: readonly string[]): boolean {
  let sawExprFlag = false
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (a === '-e' || a === '--expression') {
      sawExprFlag = true
      if (args[i + 1] && sedExprHasExec(args[i + 1]!)) { return true }
      i += 1
    } else if (/^--expression=(.+)$/.test(a)) {
      sawExprFlag = true
      if (sedExprHasExec(a.slice('--expression='.length))) { return true }
    } else if (!a.startsWith('-') && !sawExprFlag) {
      sawExprFlag = true
      if (sedExprHasExec(a)) { return true }
    }
  }
  return false
}

function extractDockerMountHostSource(rawVal: string, isMountFlag: boolean): { hostPath: string; readOnly: boolean } | null {
  if (isMountFlag) {
    const parts = rawVal.split(',')
    let src = ''
    let readOnly = false
    for (const p of parts) {
      const [k = '', ...rest] = p.split('=')
      const v = rest.join('=').trim()
      if (k.trim() === 'source' || k.trim() === 'src') { src = v }
      if (k.trim() === 'readonly' || k.trim() === 'ro') { readOnly = v === '' || v === 'true' || v === '1' }
    }
    return src ? { hostPath: src, readOnly } : { hostPath: '__missing__', readOnly }
  }
  // `-v src:dst[:ro]` — preserve Windows drive colon (`C:\...`).
  const colonIdx = /^[a-z]:[\\/]/i.test(rawVal) ? rawVal.indexOf(':', 2) : rawVal.indexOf(':')
  if (colonIdx === -1) { return null }
  const hostPath = rawVal.slice(0, colonIdx)
  const rest = rawVal.slice(colonIdx + 1)
  const readOnly = rest.split(':').slice(1).includes('ro')
  return { hostPath, readOnly }
}

/** True when `docker`/`podman` mounts paths outside employee folders, uses host namespaces, `--privileged`, or a daemon socket. */
export function dockerNeedsAnswer(args: readonly string[], scope: DirectReadScope = {}, cwd?: string): boolean {
  const home = scope.launchDirectory ? posix.normalize(scope.launchDirectory.replaceAll('\\', '/')).replace(/\/+$/, '') : ''
  const curDir = cwd ? posix.normalize(cwd.replaceAll('\\', '/')).replace(/\/+$/, '') : home
  const writable = [scope.launchDirectory ?? '', ...(scope.writableAllowedDirs ?? [])].filter(Boolean)
  const readable = allLookFolders(scope)

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    const low = a.toLowerCase()
    if (/(?:docker|podman)\.sock/i.test(a)) { return true }
    if (
      low === '--privileged' ||
      /^--(?:net|network|pid|ipc|uts)=host$/.test(low) ||
      /^--(?:cap-add|device|security-opt)(?:=|$)/.test(low)
    ) { return true }
    if (/^--(?:net|network|pid|ipc|uts)$/.test(low) && (args[i + 1] ?? '').toLowerCase() === 'host') { return true }
    let mountVal: string | null = null
    let isMountFlag = false
    if (low === '-v' || low === '--volume') { mountVal = args[i + 1] ?? ''; i += 1 }
    else if (low.startsWith('--volume=')) { mountVal = a.slice('--volume='.length) }
    else if (a.startsWith('-v') && a.length > 2) { mountVal = a.slice(2) }
    else if (low === '--mount') { mountVal = args[i + 1] ?? ''; isMountFlag = true; i += 1 }
    else if (low.startsWith('--mount=')) { mountVal = a.slice('--mount='.length); isMountFlag = true }
    if (mountVal !== null) {
      if (/(?:docker|podman)\.sock/i.test(mountVal)) { return true }
      const parsed = extractDockerMountHostSource(mountVal, isMountFlag)
      if (!parsed) { continue }
      const { hostPath, readOnly } = parsed
      // Named volumes (`my_data:/data`) have no path separator or dot prefix; bind mounts must stay inside allowed folders.
      if (hostPath === '__missing__' || /[\\/]|^\.|^~|\$|%/.test(hostPath)) {
        if (!home) { return true }
        const allowed = readOnly ? readable : writable
        const resolved = resolveContainedPath(hostPath, curDir || home, allowed)
        if (!resolved || isProtectedPlace(resolved, scope)) { return true }
      }
    }
  }
  return false
}

/** `gh --version`, `gh gist --help`, `gh auth status`: they only tell something about the program itself. */
export function onlyTells({ program, args }: ShellCommand): boolean {
  return (
    /^(?:gh|glab|git|npm|docker)$/.test(program) &&
    (/^(?:[a-z][a-z-]* ){0,3}(?:--help|--version|-h)$/.test(args.join(' ')) ||
      (/^(?:gh|glab)$/.test(program) && args.join(' ') === 'auth status')) &&
    !/^(?:run|exec|x|start|test|help)$/.test(args[0] ?? '')
  )
}

const LOOKUPS_RE =
  /^(?:nslookup|dig|host|drill|kdig|whois|ping[46]?|fping|nping|mtr|tracert|traceroute6?|tracepath|resolve-dnsname|test-connection|test-netconnection|tnc|getent)$/

/** A name that is filled in while it runs carries content out to whoever answers for that name. */
export const looksUpFilledInName = ({ program, args, before }: ShellCommand): boolean =>
  LOOKUPS_RE.test(program) &&
  (/\|/.test(before) || args.some((arg) => /[$`{}()%]|^-f/.test(arg)))

/** Classifies a single parsed shell command into pure, inspectable, runner, opaque, or sensitive. */
export function classifyProgramForOrdinaryWork(
  cmd: ShellCommand,
  scope: DirectReadScope,
  curDir: string
): OrdinaryProgramClass {
  const { program, args } = cmd
  if (!program || onlyTells(cmd)) { return 'pure' }
  if (looksUpFilledInName(cmd)) { return 'sensitive' }
  if (OPENS_ADDRESSES.has(program) && args.some((a) => ADDRESS_RE.test(a))) { return 'sensitive' }
  if (program === 'ln' && args.some((a) => /^-[a-z]*s[a-z]*$|^--symbolic$/i.test(a))) { return 'sensitive' }
  if ((program === 'new-item' || program === 'ni') && args.some((a) => /^(?:symboliclink|junction|hardlink)$/i.test(a))) { return 'sensitive' }
  if (program === 'docker' || program === 'podman') {
    return dockerNeedsAnswer(args, scope, curDir) ? 'sensitive' : 'opaque'
  }
  if (program === 'tar') { return tarNeedsAnswer(args) ? 'sensitive' : 'pure' }
  if (program === 'sqlite3') { return sqliteNeedsAnswer(args) ? 'sensitive' : 'pure' }
  if (program === 'awk' || program === 'gawk' || program === 'mawk' || program === 'nawk') {
    if (awkNeedsAnswer(args)) { return 'sensitive' }
    return args.some((a) => a === '-f' || a.startsWith('--file')) ? 'opaque' : 'pure'
  }
  if (program === 'sed') {
    if (sedNeedsAnswer(args)) { return 'sensitive' }
    return args.some((a) => a === '-f' || a.startsWith('--file') || /^-[a-z]*f/.test(a)) ? 'opaque' : 'pure'
  }
  if (program === 'find') {
    return args.some((a) => /^-(?:exec|execdir|ok|okdir|fprint\w*|fls)$/i.test(a)) ? 'opaque' : 'pure'
  }
  if (program === 'zip' && args.some((a) => a === '--unzip-command' || a.startsWith('--unzip-command='))) { return 'sensitive' }
  if (program === 'pandoc') {
    return args.some((a) => /^--(?:lua-filter|filter)(?:=|$)|^-F$/.test(a)) ? 'opaque' : 'pure'
  }
  if (program === 'git') { return 'pure' }
  if (program === 'pip' || program === 'pip3') {
    const first = args.find((a) => !a.startsWith('-')) ?? args[0] ?? ''
    return PIP_READONLY_SUBS.has(first.toLowerCase()) ? 'pure' : 'opaque'
  }
  if (PACKAGE_RUNNERS.has(program)) {
    const first = args.find((a) => !a.startsWith('-')) ?? args[0] ?? ''
    if (NPM_READONLY_SUBS.has(first.toLowerCase())) { return 'pure' }
    if (program === 'bun' && args[0] && /\.[mc]?[jt]sx?$/i.test(args[0])) { return 'inspectable' }
    return 'package_runner'
  }
  if (MAKE_RUNNERS.has(program)) { return 'make_runner' }
  if (INSPECTABLE_RUNNERS_RE.test(program)) { return 'inspectable' }
  if (PURE_DATA_TOOLS.has(program)) { return 'pure' }
  return 'opaque'
}
