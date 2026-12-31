// Tool servers that a package runner starts: the first start may download the package, which takes longer than a
// program that is installed.
import type { BotToolServer } from '../bot-tools'

const RUNNERS = new Set(['npx', 'pnpx', 'bunx', 'uvx'])
/** Programs that are a runner only with these first words. */
const RUNNER_WORDS: Readonly<Record<string, readonly string[]>> = {
  pnpm: ['dlx'],
  yarn: ['dlx'],
  npm: ['exec', 'x'],
  bun: ['x'],
  pipx: ['run'],
  uv: ['tool', 'x']
}

const programName = (command: string): string =>
  (command.split(/[\\/]/).at(-1) ?? '').toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')

export function isPackageRunnerServer(server: BotToolServer): boolean {
  if ('url' in server) {
    return false
  }
  const name = programName(server.command)
  const firstWord = server.args.find((arg) => !arg.startsWith('-')) ?? ''
  // `cmd /c npx ...`, as many guides for Windows write it.
  if (name === 'cmd') {
    const [, ...rest] = server.args.slice(server.args.findIndex((arg) => arg.toLowerCase() === '/c'))
    return rest.length > 0 && isPackageRunnerServer({ name: server.name, command: rest[0]!, args: rest.slice(1) })
  }
  return RUNNERS.has(name) || (Object.hasOwn(RUNNER_WORDS, name) && RUNNER_WORDS[name]!.includes(firstWord))
}
