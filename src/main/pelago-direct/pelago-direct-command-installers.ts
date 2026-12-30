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
  ['cargo', installer(['install', 'binstall', 'add'], ['--path', '-p', '--package'])],
  ['go', installer(['install', 'get'])],
  ['gem', installer(['install', 'update'])],
  ['bundle', installer(['add'])],
  ['composer', installer(['require'])],
  ['dotnet', installer(['add', 'tool', 'workload'])],
  // Fetches whole browsers.
  ['playwright', installer(['install'])]
])
const SYSTEM_INSTALLERS = new Set([
  'winget', 'choco', 'scoop', 'brew', 'apt', 'apt-get', 'apk', 'dnf', 'yum', 'pacman', 'conda', 'mamba',
  'flatpak', 'snap', 'mise', 'asdf', 'rustup', 'dpkg', 'rpm', 'zypper', 'emerge', 'port'
])
const SYSTEM_INSTALL_VERBS = new Set([
  'install', 'reinstall', 'add', 'create', 'upgrade', 'dist-upgrade', 'full-upgrade', 'remove',
  'uninstall', 'purge', 'autoremove', 'tap', 'bundle', 'services', 'update', 'toolchain', 'component', 'target'
])
/** Standard local project binaries frequently run via `npx` without downloading new packages. */
const LOCAL_NPX_TOOLS = new Set([
  'tsc', 'vitest', 'jest', 'mocha', 'eslint', 'oxlint', 'prettier', 'biome', 'vite', 'next', 'nuxt',
  'astro', 'webpack', 'esbuild', 'rollup', 'tsup', 'tsx', 'ts-node', 'turbo', 'svelte-check', 'vue-tsc',
  'storybook', 'tailwindcss', 'stylelint', 'typedoc', 'prisma', 'drizzle-kit', 'playwright',
  'ng', 'nx', 'cypress', 'nodemon', 'concurrently', 'rimraf', 'tauri', 'knip', 'lint-staged', 'babel',
  'swc', 'postcss', 'sass', 'c8', 'nyc', 'ava', 'karma', 'depcheck', 'madge', 'http-server', 'serve',
  'graphql-codegen', 'openapi-typescript', 'changeset', 'markdownlint', 'cspell', 'size-limit',
  'lerna', 'gulp', 'grunt', 'parcel', 'remotion', 'marp'
])
/** A local folder or wheel/tarball already in the workspace (never `file:` aliases, which stand alone). */
const LOCAL_PACKAGE_RE = /^(?:\.|link:)|^(?!\w+:\/\/).*\.(?:whl|tar\.gz|tgz)$/i
const NON_DEFAULT_SOURCE_FLAG_RE = /^(?:--registry|--index-url|--extra-index-url|--find-links|--default-index|-i)(?:=|$)/i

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
  const before = args.slice(0, tool === -1 ? undefined : tool)
  const target = tool === -1 ? '' : (args[tool] ?? '')
  if (before.some((arg) => arg === '--no-install' || arg === '--no')) {
    return false
  }
  if (
    before.some((arg) =>
      /^(?:-y|--yes(?:=|$)|-p|--package(?:=|$)|-c|--call(?:=|$)|--registry(?:=|$)|--prefer-online)$/i.test(arg)
    ) ||
    /^(?:@[^/]+\/|@?[^-\s@]+@\S+|(?:@[^/]+\/)?create-|(?:github|gitlab|bitbucket|gist):)|\w+:\/\//i.test(target)
  ) {
    return true
  }
  if (target.toLowerCase() === 'playwright' && args.slice(tool + 1).includes('install')) {
    return true
  }
  return target !== '' && !LOCAL_NPX_TOOLS.has(target.toLowerCase())
}

function systemInstallerNeedsAnswer(program: string, args: readonly string[]): boolean {
  if (program === 'pacman' && args.some((arg) => /^-[A-Za-z]*[SRU]/.test(arg))) {
    return true
  }
  if ((program === 'dpkg' || program === 'rpm') && args.some((arg) => /^-(?:i|U|r|P|-install|-upgrade|-remove|-purge)$/.test(arg))) {
    return true
  }
  return args.some((arg) => SYSTEM_INSTALL_VERBS.has(arg))
}

export function installsNamedPackage(command: ShellCommand): boolean {
  const { program, args } = asPip(command)
  if (SYSTEM_INSTALLERS.has(program)) {
    return systemInstallerNeedsAnswer(program, args)
  }
  if (program === 'npx') {
    return runsFetchedTool(args)
  }
  const known = INSTALLERS.get(program)
  const named = namedArguments(
    // `-qr list.txt` is `-q -r list.txt`.
    program === 'pip' ? args.map((arg) => (/^-[a-z]+r$/.test(arg) ? '-r' : arg)) : args,
    known?.optionsWithValue ?? new Set(JS_OPTIONS)
  )
  const start = named[0] === 'workspace' ? 2 : named[0] === 'global' ? 1 : 0
  if ((program === 'npm' && named[start] === 'exec') || (program === 'bun' && named[start] === 'x')) {
    return true
  }
  if (!known) {
    return false
  }
  const verb = named[start] ?? ''
  if (program === 'uv') {
    if (
      (verb === 'python' && named[start + 1] === 'install') ||
      (verb === 'self' && named[start + 1] === 'update') ||
      args.some((arg) => /^(?:-w|--with(?:-(?:editable|requirements))?(?:=|$))/.test(arg) || arg.includes('://'))
    ) {
      return true
    }
  }
  if (!known.verbs.has(verb)) {
    return false
  }
  const names = named.slice(start + 1)
  if (program === 'cargo' && (verb === 'install' || verb === 'binstall')) {
    return true
  }
  if (program === 'dotnet' && (names[0] === 'restore' || names[0] === 'list' || names.includes('reference'))) {
    return false
  }
  return (
    program === 'playwright' ||
    (program === 'gem' && verb === 'update') ||
    names.some(
      (name) =>
        !LOCAL_PACKAGE_RE.test(name) &&
        !(program === 'pip' && /^(?:pip|setuptools|wheel)$/.test(name))
    ) ||
    args.some((arg) => arg.includes('://') || NON_DEFAULT_SOURCE_FLAG_RE.test(arg))
  )
}
