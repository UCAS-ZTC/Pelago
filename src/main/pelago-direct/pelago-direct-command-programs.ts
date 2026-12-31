// Programs that need an answer of their own although the matter is approved: they publish, drop work, install
// packages by name, change the system, or run what they are sent.
import { isCatalogFreePelagoInCompound } from './pelago-cli-command-check'
import { installsNamedPackage, JS_OPTIONS } from './pelago-direct-command-installers'
import { isCodeProgram, isShell, programName } from './pelago-direct-command-nesting'
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import type { DirectReadScope } from './pelago-direct-plain-read'
import {
  awkNeedsAnswer,
  dockerNeedsAnswer,
  onlyTells,
  sedNeedsAnswer,
  sqliteNeedsAnswer,
  tarNeedsAnswer
} from './pelago-direct-program-classes'

const PELAGO_CLI_PROGRAMS = new Set(['pelago', 'orca', 'orca-dev'])

const ALWAYS_ASK = new Set([
  // Deleting
  'rd', 'ri', 'erase', 'truncate', 'dd', 'format', 'dropdb',
  // System and other processes
  'su', 'shutdown', 'reboot', 'reg', 'sc', 'at', 'service', 'kill', 'msiexec', 'mklink',
  'start-service', 'stop-service', 'restart-service', 'set-service',
  // Accounts, disks, start-up, drivers, policies, and other computers
  'net', 'net1', 'wmic', 'bcdedit', 'vssadmin', 'wbadmin', 'cipher', 'dism', 'secedit', 'auditpol', 'gpupdate',
  'manage-bde', 'mountvol', 'pnputil', 'winrm', 'winrs', 'psexec', 'logoff', 'forfiles', 'cscript', 'wscript',
  'installutil', 'regasm', 'regsvcs', 'msbuild', 'odbcconf', 'useradd', 'userdel', 'usermod', 'passwd', 'visudo',
  'mount', 'umount', 'iptables', 'ufw', 'modprobe', 'insmod', 'sysctl', 'osascript', 'new-localuser',
  'add-localgroupmember', 'new-psdrive', 'enter-pssession', 'new-pssession', 'set-netfirewallrule',
  'new-netfirewallrule', 'set-mppreference', 'add-mppreference', 'invoke-cimmethod', 'invoke-wmimethod',
  // PowerShell dangerous aliases (command position only)
  'icm', 'invoke-command', 'saps', 'start-process', 'spps', 'spsv', 'sasv', 'clc',
  'sal', 'set-alias', 'nal', 'new-alias',
  // Publishing, billing, and remote state
  'gh', 'glab', 'helm', 'ansible', 'aws', 'az', 'fly', 'deploy', 'gh-pages', 'semantic-release', 'surge',
  'stripe', 'doctl', 'aliyun', 'tccli', 'gsutil', 'azcopy', 's3cmd',
  // Network and outbound mail
  'ssh', 'ftp', 'nc', 'mail', 'mailx', 'mutt', 'msmtp', 'yt-dlp', 'aria2c', 'degit', 'giget',
  'xh', 'httpie', 'wscat', 'websocat', 'grpcurl', 'smtplib', 'ftplib', 'webbrowser',
  // Hidden commands and secrets
  'eval', 'security', 'vault', 'op', 'pass', 'gpg', 'env',
  // Pelago daemon always stands alone; Pelago CLI commands are judged by their catalog tier below.
  'orcad',
  // Running or installing a package straight from the network
  'bunx', 'uvx', 'pnpx', 'pipx', 'ensurepip', 'easy_install'
])

const GIT_OPTIONS_WITH_VALUE = new Set([
  '-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix'
])
const GIT_ASK = new Set([
  'push', 'clean', 'filter-branch', 'filter-repo', 'update-ref', 'send-email',
  // These take an address of the employee's choice.
  'clone', 'ls-remote'
])
/** Settings that never hold a password or an address. */
const PLAIN_GIT_SETTING_RE = /^(?:user|core|init|branch|color|pull|merge|diff|alias)\.[\w.-]+$/i

function gitOnlyLooks(name: string, rest: readonly string[]): boolean {
  const [first = '', second = ''] = rest
  switch (name) {
    case 'config':
      return /^(?:--get|get)$/.test(first) && rest.length === 2 && PLAIN_GIT_SETTING_RE.test(second)
    case 'remote':
      return rest.length === 0 || (rest.length === 1 && /^(?:-v|--verbose|show)$/.test(first))
    case 'stash':
      return first === 'list' || first === 'show'
    case 'submodule':
      return /^(?:|status|summary)$/.test(first)
    case 'restore':
      return rest.includes('--staged') && !rest.some((arg) => /^(?:-W|--worktree)$/.test(arg))
    default:
      return true
  }
}

/** `git checkout HEAD~1 a.ts` and `git checkout a.ts` replace the file; a branch name does not. */
function checksOutFiles(rest: readonly string[]): boolean {
  const named = rest.filter((arg) => !arg.startsWith('-'))
  return (
    rest.some((arg) => arg === '--' || arg === '.') ||
    (!rest.some((arg) => /^(?:-[bBt]|--orphan|--track)$/.test(arg)) &&
      (named.length > 1 || /\.[a-z]\w{0,4}$/i.test(named[0] ?? '')))
  )
}

const DANGEROUS_GIT_CONFIG_RE =
  /^(?:alias|core\.(?:pager|fsmonitor|hookspath|sshcommand|editor|askpass|worktree|gitproxy)|pager|diff\.(?:external|.*textconv)|filter|credential|include|includeif|http|url)(?:\.|=|$)/i

function gitNeedsAnswer(args: readonly string[]): boolean {
  let index = 0
  while (args[index]?.startsWith('-')) {
    index += GIT_OPTIONS_WITH_VALUE.has(args[index]!) ? 2 : 1
  }
  const name = (args[index] ?? '').toLowerCase()
  const rest = args.slice(index + 1)
  return (
    GIT_ASK.has(name) ||
    !gitOnlyLooks(name, rest) ||
    args.slice(0, index).some((arg, i) =>
      DANGEROUS_GIT_CONFIG_RE.test(arg.replace(/^-c(?=\S)/, '')) &&
      (arg.startsWith('-c') || args[i - 1] === '-c')
    ) ||
    (name === 'bisect' && rest[0] === 'run') ||
    (name === 'grep' && rest.some((arg) => /^(?:-O|--open-files-in-pager(?:=|$))/.test(arg))) ||
    args.some((arg) => /^--(?:ext-diff|textconv|exec-path(?:=|$)|upload-pack(?:=|$)|receive-pack(?:=|$))$/.test(arg)) ||
    rest.some(
      (arg) =>
        /^(?:--force\S*|-f|--hard|--discard-changes|-[dD]|--delete|\S+:\/\/\S+)$/.test(arg) &&
        !(name === 'add' && /^(?:-f|--force)$/.test(arg))
    ) ||
    (name === 'checkout' && checksOutFiles(rest)) ||
    ((name === 'subtree' || name === 'lfs') && rest.includes('push')) ||
    (name === 'worktree' && rest.includes('remove'))
  )
}

const TASK_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'make', 'just', 'gradle', 'gradlew', 'rake', 'task'])
const PUBLISHERS = new Set([
  ...TASK_RUNNERS, 'cargo', 'twine', 'poetry', 'uv', 'docker', 'podman', 'gem', 'dotnet', 'nuget', 'mvn', 'hf',
  'huggingface-cli'
])
const PUBLISH_VERB_RE = /^(?:publish\w*|unpublish|deprecate|owner|access|push|upload|register|login|adduser|token|deploy|download)(?:$|:)/i
/** `docs:deploy`, `deploy-prod`, `release`; `build:release` only builds. */
const PUBLISH_NAME_RE = /(?:^|[-_:.])(?:publish|unpublish|deploy)(?:$|[-_:.])|^(?:release|upload)(?:$|:)/i
const CHECKING_NAME_RE = /test|spec|check|lint/i
/** Programs for which `deploy` is only the name of a file, folder or branch. */
const NAMES_FILES = new Set([
  'cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location', 'ls', 'dir', 'gci', 'get-childitem', 'cat',
  'type', 'gc', 'get-content', 'mkdir', 'md', 'new-item', 'ni', 'touch', 'test-path', 'cp', 'copy',
  'copy-item', 'mv', 'move', 'move-item', 'git', 'grep', 'rg', 'findstr', 'select-string', 'sls', 'find', 'tree',
  'echo', 'write-output', 'write-host', 'printf', 'which', 'where', 'get-command', 'code', 'test', 'for', 'tar'
])

/** `npm --prefix web publish`, `cdk deploy`, `node scripts/deploy.js`; `npm test -- login.test.ts` names a test. */
function publishes({ program, args }: ShellCommand): boolean {
  const named = namedArguments(args, new Set(JS_OPTIONS))
  if (isCodeProgram(program) || isShell(program)) {
    const script = named[0] ?? ''
    return !/\s/.test(script) && isPublishName(programName(script).replace(/\.\w+$/, ''))
  }
  if (
    isPublishName(program) ||
    (/^(?:docker|podman)$/.test(program) &&
      args.some((arg) =>
        /^(?:--push|-H|--host(?:=|$)|--context(?:=|$)|push|login|up|down|rm|rmi|remove|destroy|prune)$/.test(arg)
      ))
  ) {
    return true
  }
  if (!PUBLISHERS.has(program)) {
    return !NAMES_FILES.has(program) && /^(?:gh-)?(?:deploy|publish|unpublish)$/.test(named[0] ?? '')
  }
  return (
    named[0] !== 'test' &&
    (named.slice(0, 3).some((arg) => PUBLISH_VERB_RE.test(arg)) ||
      (TASK_RUNNERS.has(program) && named.slice(0, 2).some(isPublishName)) ||
      (/^(?:docker|podman)$/.test(program) && named.includes('prune')))
  )
}

function isPublishName(name: string): boolean {
  return PUBLISH_NAME_RE.test(name) && !CHECKING_NAME_RE.test(name)
}

/** Programs that start another one, with the words that stand before it. */
const RUNS_OTHERS: readonly { programs: ReadonlySet<string>; words: readonly string[] }[] = [
  {
    programs: new Set(['uv', 'poetry', 'pdm', 'pipenv', 'rye', 'hatch', 'conda', 'mamba']),
    words: ['run']
  },
  { programs: new Set(['npm', 'pnpm', 'yarn', 'bundle', 'docker', 'podman']), words: ['exec'] },
  { programs: new Set(['git']), words: ['bisect', 'run'] },
  {
    programs: new Set(['corepack', 'cross-env', 'dotenv', 'npx', 'wsl', 'cmd', 'powershell', 'pwsh']),
    words: []
  }
]
const RUN_OPTIONS_WITH_VALUE = new Set([
  '--with', '-w', '--python', '-p', '--extra', '--group', '--project', '--directory', '--package', '--env-file', '-u',
  '--user', '--workdir', '-e', '--env', '-n', '--name', '--prefix', '-f', '-d', '-executionpolicy',
  '--registry', '--cache', '--userconfig'
])

/** The program behind a wrapper: `python -m twine upload x`, `uv run pip install x`, `docker exec app npm ...`. */
function wrappedCommand(command: ShellCommand): ShellCommand | null {
  const { program } = command
  if (/^(?:python[\d.]*|py)$/.test(program)) {
    const module = command.args.findIndex((arg) => arg === '-m' || /^-m\S+/.test(arg))
    const isFirst =
      module !== -1 &&
      namedArguments(command.args.slice(0, module), new Set(['-X', '-W'])).length === 0
    if (!isFirst) {
      return null
    }
    const arg = command.args[module]!
    const rest = arg === '-m' ? command.args.slice(module + 1) : [arg.slice(2), ...command.args.slice(module + 1)]
    return started(command, rest)
  }
  const args = command.args[0] === 'compose' ? command.args.slice(1) : command.args
  const words = RUNS_OTHERS.find(({ programs }) => programs.has(program))?.words
  if (!words || words.some((word, index) => args[index] !== word)) {
    return null
  }
  let index = words.length
  let toSkip = /^(?:docker|podman)$/.test(program) ? 1 : 0
  for (; index < args.length; index += 1) {
    const arg = args[index]!
    if (RUN_OPTIONS_WITH_VALUE.has(arg.toLowerCase())) {
      index += 1
    } else if (!/^-|^\w+=/.test(arg) && toSkip-- <= 0) {
      break
    }
  }
  // `powershell format.ps1` starts a script of that name.
  return isShell(program) && /[.\\/\s]/.test(args[index] ?? '')
    ? null
    : started(command, args.slice(index))
}

function started(wrapper: ShellCommand, [first = '', ...args]: readonly string[]): ShellCommand | null {
  return first === '' ? null : { ...wrapper, program: programName(first), args }
}

/** `... | bash` runs whatever comes in; `... | python -m json.tool` only reads it. */
function runsPipedText({ before, program, args, receivesText }: ShellCommand): boolean {
  if (!/(?:^|[^|])\|&?$/.test(before)) {
    return false
  }
  return (
    isShell(program) ||
    (isCodeProgram(program) &&
      program !== 'awk' &&
      // Code that stands in the command itself was judged with it.
      !receivesText &&
      args.every((arg) => arg === '-' || (arg.startsWith('-') && !/^-[mcep]$|^--eval$/.test(arg))))
  )
}

function rgNeedsAnswer(args: readonly string[]): boolean {
  return args.some((arg) =>
    /^(?:--pre(?:=|$)|--hostname-bin(?:=|$)|--hidden|--no-ignore|-[a-z]*u[a-z]*u)/i.test(arg)
  )
}

export function programNeedsAnswer(command: ShellCommand, scope: DirectReadScope = {}, cwd?: string): boolean {
  let current: ShellCommand | null = command
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (onlyTells(current)) {
      return false
    }
    if (
      ALWAYS_ASK.has(current.program) ||
      (PELAGO_CLI_PROGRAMS.has(current.program) && !isCatalogFreePelagoInCompound(current, scope)) ||
      (current.program === 'git' && gitNeedsAnswer(current.args)) ||
      (current.program === 'rg' && rgNeedsAnswer(current.args)) ||
      (current.program === 'tar' && tarNeedsAnswer(current.args)) ||
      (current.program === 'sqlite3' && sqliteNeedsAnswer(current.args)) ||
      ((current.program === 'awk' || current.program === 'gawk' || current.program === 'mawk' || current.program === 'nawk') && awkNeedsAnswer(current.args)) ||
      (current.program === 'sed' && sedNeedsAnswer(current.args)) ||
      ((current.program === 'docker' || current.program === 'podman') && dockerNeedsAnswer(current.args, scope, cwd)) ||
      installsNamedPackage(current) ||
      publishes(current) ||
      runsPipedText(current)
    ) {
      return true
    }
    current = wrappedCommand(current)
  }
  return false
}
