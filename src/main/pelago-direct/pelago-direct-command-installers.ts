// Installing what the project lists is part of the work; naming a package runs new code from the network.
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'

type Installer = { verbs: ReadonlySet<string>; optionsWithValue: ReadonlySet<string> }

export const JS_OPTIONS = [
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
const installer = (verbs: string[], optionsWithValue: string[] = []): Installer => ({
  verbs: new Set(verbs),
  optionsWithValue: new Set(optionsWithValue)
})
const JS = { verbs: JS_VERBS, optionsWithValue: new Set(JS_OPTIONS) }
const INSTALLERS: ReadonlyMap<string, Installer> = new Map([
  ['npm', { verbs: JS_VERBS, optionsWithValue: new Set([...JS_OPTIONS, '-w']) }],
  ['pnpm', JS],
  ['yarn', JS],
  ['bun', JS],
  ['pip', PIP],
  ['pipenv', { ...PIP, verbs: new Set(['install']) }],
  ['uv', installer(['add', 'tool'])],
  ['poetry', installer(['add'], ['-G', '--group'])],
  ['pdm', installer(['add'], ['-G', '--group'])],
  ['cargo', installer(['install', 'add'], ['--path', '-p', '--package'])],
  ['go', installer(['install', 'get'])],
  ['gem', installer(['install'])],
  ['bundle', installer(['add'])],
  ['composer', installer(['require'])],
  ['dotnet', installer(['add', 'tool', 'workload'])],
  // Fetches whole browsers.
  ['playwright', installer(['install'])]
])
const SYSTEM_INSTALLERS = new Set([
  'winget', 'choco', 'scoop', 'brew', 'apt', 'apt-get', 'apk', 'dnf', 'yum', 'pacman', 'conda', 'mamba'
])
const SYSTEM_INSTALL_VERBS = new Set(['install', 'add', 'create', 'upgrade', 'remove', 'uninstall'])
/** A package file or folder that is already here. */
const LOCAL_PACKAGE_RE = /^(?:\.|file:|link:)|^(?!\w+:\/\/).*\.(?:whl|tar\.gz|tgz)$/i

/** `uv pip` and `pip3.12` are all pip. */
function asPip({ program, args }: ShellCommand): { program: string; args: readonly string[] } {
  if (program === 'uv' && args[0] === 'pip') {
    return { program: 'pip', args: args.slice(1) }
  }
  return { program: /^pip[\d.]*$/.test(program) ? 'pip' : program, args }
}

function runsFetchedTool(args: readonly string[]): boolean {
  // Later options belong to the tool: `npx tsc -p .`.
  const tool = args.findIndex((arg) => !arg.startsWith('-'))
  return (
    args
      .slice(0, tool === -1 ? undefined : tool + 1)
      .some((arg) => /^(?:-y|--yes|-p|--package\S*|@?[^-\s@]+@\S+)$/.test(arg)) ||
    /^(?:@[^/]+\/)?create-/.test(args[tool] ?? '')
  )
}

export function installsNamedPackage(command: ShellCommand): boolean {
  const { program, args } = asPip(command)
  if (SYSTEM_INSTALLERS.has(program)) {
    return args.some((arg) => SYSTEM_INSTALL_VERBS.has(arg))
  }
  if (program === 'npx') {
    return runsFetchedTool(args)
  }
  if ((program === 'npm' && args[0] === 'exec') || (program === 'bun' && args[0] === 'x')) {
    return true
  }
  const known = INSTALLERS.get(program)
  if (!known) {
    return false
  }
  const named = namedArguments(
    // `-qr list.txt` is `-q -r list.txt`.
    program === 'pip' ? args.map((arg) => (/^-[a-z]+r$/.test(arg) ? '-r' : arg)) : args,
    known.optionsWithValue
  )
  const start = named[0] === 'workspace' ? 2 : named[0] === 'global' ? 1 : 0
  if (!known.verbs.has(named[start] ?? '')) {
    return program === 'uv' && args.some((arg) => /^--with(?:=|$)/.test(arg))
  }
  const names = named.slice(start + 1)
  if (program === 'dotnet' && (names[0] === 'restore' || names[0] === 'list' || names.includes('reference'))) {
    return false
  }
  return (
    program === 'playwright' ||
    names.some(
      (name) =>
        !LOCAL_PACKAGE_RE.test(name) &&
        !(program === 'pip' && /^(?:pip|setuptools|wheel)$/.test(name))
    ) ||
    args.some((arg) => arg.includes('://'))
  )
}
