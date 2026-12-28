// Programs that need an answer of their own although the matter is approved: they publish, drop work, install
// packages by name, change the system, or run what they are sent.
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'

const ALWAYS_ASK = new Set([
  // Deleting
  'rd', 'ri', 'erase', 'truncate', 'dd', 'format',
  // System and other processes
  'su', 'shutdown', 'reboot', 'reg', 'sc', 'at', 'service', 'kill',
  // Publishing and remote state
  'gh', 'glab', 'helm', 'ansible', 'aws', 'az', 'fly', 'deploy',
  // Network
  'ssh', 'ftp', 'nc', 'mail',
  // Hidden commands and secrets
  'eval', 'security', 'vault', 'op', 'pass', 'gpg',
  // Pelago's own command line, which has its own rules
  'pelago', 'orca', 'orca-dev', 'orcad',
  // Running a package straight from the network
  'bunx', 'uvx', 'pnpx', 'pipx'
])

const GIT_OPTIONS_WITH_VALUE = new Set([
  '-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix'
])
const GIT_ASK = new Set([
  'push', 'clean', 'config', 'remote', 'filter-branch', 'filter-repo', 'update-ref', 'stash', 'restore',
  'send-email',
  // These take an address of the employee's choice.
  'clone', 'ls-remote', 'submodule'
])

function gitNeedsAnswer(args: readonly string[]): boolean {
  let index = 0
  while (args[index]?.startsWith('-')) {
    index += GIT_OPTIONS_WITH_VALUE.has(args[index]!) ? 2 : 1
  }
  const name = (args[index] ?? '').toLowerCase()
  const rest = args.slice(index + 1)
  return (
    GIT_ASK.has(name) ||
    args.slice(0, index).some((arg) => /^alias\./i.test(arg)) ||
    rest.some((arg) =>
      /^(?:--force\S*|-f|--hard|--discard-changes|-[dD]|--delete|\S+:\/\/\S+)$/.test(arg)
    ) ||
    (name === 'checkout' && rest.some((arg) => arg === '--' || arg === '.')) ||
    ((name === 'subtree' || name === 'lfs') && rest.includes('push')) ||
    (name === 'worktree' && rest.includes('remove'))
  )
}

type Installer = { verbs: ReadonlySet<string>; optionsWithValue: ReadonlySet<string> }

const JS_OPTIONS = [
  '--prefix', '-C', '--dir', '--cwd', '--filter', '-F', '--workspace', '--registry', '--cache', '--loglevel',
  '--omit', '--include'
]
const JS_VERBS = new Set(['install', 'i', 'add', 'create', 'init', 'dlx'])
const PIP: Installer = {
  verbs: new Set(['install', 'download']),
  optionsWithValue: new Set([
    '-r', '--requirement', '-c', '--constraint', '-e', '--editable', '-t', '--target', '--prefix', '--root',
    '--python', '--cache-dir', '--progress-bar', '--platform', '--python-version', '--only-binary',
    '--no-binary', '-i', '--index-url', '--extra-index-url', '-f', '--find-links', '--trusted-host',
    '--proxy', '--timeout', '--retries', '--log'
  ])
}
const ADD: Installer = { verbs: new Set(['add']), optionsWithValue: new Set(['-G', '--group']) }
const INSTALLERS: ReadonlyMap<string, Installer> = new Map([
  ['npm', { verbs: JS_VERBS, optionsWithValue: new Set([...JS_OPTIONS, '-w']) }],
  ['pnpm', { verbs: JS_VERBS, optionsWithValue: new Set(JS_OPTIONS) }],
  ['yarn', { verbs: JS_VERBS, optionsWithValue: new Set(JS_OPTIONS) }],
  ['bun', { verbs: JS_VERBS, optionsWithValue: new Set(JS_OPTIONS) }],
  ['pip', PIP],
  ['pipenv', { ...PIP, verbs: new Set(['install']) }],
  ['uv', { verbs: new Set(['add', 'tool']), optionsWithValue: new Set() }],
  ['poetry', ADD],
  ['pdm', ADD],
  ['cargo', { verbs: new Set(['install', 'add']), optionsWithValue: new Set(['--path', '-p', '--package']) }],
  ['go', { verbs: new Set(['install', 'get']), optionsWithValue: new Set() }],
  ['gem', { verbs: new Set(['install']), optionsWithValue: new Set() }],
  ['composer', { verbs: new Set(['require']), optionsWithValue: new Set() }],
  ['dotnet', { verbs: new Set(['add', 'tool', 'workload']), optionsWithValue: new Set() }]
])
const SYSTEM_INSTALLERS = new Set([
  'winget', 'choco', 'scoop', 'brew', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'conda', 'mamba'
])
const SYSTEM_INSTALL_VERBS = new Set(['install', 'add', 'upgrade', 'remove', 'uninstall'])

/** `python -m pip`, `uv pip` and `pip3.12` are all pip. */
function asPip({ program, args }: ShellCommand): { program: string; args: readonly string[] } {
  if (/^python[\d.]*$|^py$/.test(program) && args[0] === '-m' && args[1] === 'pip') {
    return { program: 'pip', args: args.slice(2) }
  }
  if (program === 'uv' && args[0] === 'pip') {
    return { program: 'pip', args: args.slice(1) }
  }
  return { program: /^pip[\d.]*$/.test(program) ? 'pip' : program, args }
}

/** Installing what the project lists is part of the work; naming a package runs new code from the network. */
function installsNamedPackage(command: ShellCommand): boolean {
  const { program, args } = asPip(command)
  if (SYSTEM_INSTALLERS.has(program)) {
    return args.some((arg) => SYSTEM_INSTALL_VERBS.has(arg))
  }
  if (program === 'npx') {
    // Later options belong to the tool: `npx tsc -p .`.
    const tool = args.findIndex((arg) => !arg.startsWith('-'))
    return args
      .slice(0, tool === -1 ? undefined : tool + 1)
      .some((arg) => /^(?:-y|--yes|-p|--package\S*|@?[^-\s@]+@\S+)$/.test(arg))
  }
  const installer = INSTALLERS.get(program)
  if (!installer) {
    return false
  }
  const named = namedArguments(args, installer.optionsWithValue)
  const start = named[0] === 'workspace' ? 2 : named[0] === 'global' ? 1 : 0
  if (!installer.verbs.has(named[start] ?? '')) {
    return program === 'uv' && args.includes('--with')
  }
  const isRoutine = program === 'pip' ? /^(?:\.|(?:pip|setuptools|wheel)$)/ : /^(?:\.|file:|link:)/
  return (
    named.slice(start + 1).some((name) => !isRoutine.test(name)) ||
    args.some((arg) => arg.includes('://'))
  )
}

const PUBLISHERS = new Set([
  'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'twine', 'poetry', 'uv', 'docker', 'podman', 'gem', 'dotnet', 'nuget',
  'mvn', 'gradle', 'gradlew', 'make', 'just'
])
const PUBLISH_VERB_RE = /^(?:publish|unpublish|push|upload|login|adduser|token|deploy)(?:$|:)/i

/** `npm --prefix web publish`, `dotnet nuget push x`; `npm test -- login.test.ts` only names a test. */
function publishes({ program, args }: ShellCommand): boolean {
  const named = PUBLISHERS.has(program) ? namedArguments(args, new Set(JS_OPTIONS)) : []
  return named[0] !== 'test' && named.slice(0, 3).some((arg) => PUBLISH_VERB_RE.test(arg))
}

/** `… | bash` runs whatever comes in; `… | python -m json.tool` only reads it. */
function runsPipedText({ before, program, args }: ShellCommand): boolean {
  if (!/(?:^|[^|])\|&?$/.test(before)) {
    return false
  }
  return (
    /^(?:sh|bash|zsh|dash|cmd|powershell|pwsh)$/.test(program) ||
    (/^(?:python[\d.]*|py|node|deno|bun|perl|ruby)$/.test(program) &&
      args.every((arg) => arg === '-' || (arg.startsWith('-') && !/^-[mcep]$|^--eval$/.test(arg))))
  )
}

export function programNeedsAnswer(command: ShellCommand): boolean {
  return (
    ALWAYS_ASK.has(command.program) ||
    (command.program === 'git' && gitNeedsAnswer(command.args)) ||
    installsNamedPackage(command) ||
    publishes(command) ||
    runsPipedText(command)
  )
}
