export const CLI_GLOBAL_VALUE_FLAGS: readonly string[] = ['pairing-code', 'environment']
export const CLI_GLOBAL_FLAGS: readonly string[] = ['help', 'json', ...CLI_GLOBAL_VALUE_FLAGS]

export const CLI_BOOLEAN_FLAGS = new Set([
  'accept-changed-state',
  'activate',
  'agent-wait',
  'all',
  'allow-failed-archive-hook',
  'allow-public',
  'allow-system-shortcut',
  'annotate',
  'attachments',
  'check',
  'children',
  'comments',
  'compact',
  'connect',
  'current',
  'current-json',
  'current-sqlite',
  'debug',
  'delete-branch',
  'delta',
  'dry-run',
  'enter',
  'exact-pages',
  'focus',
  'grant-desktop-control',
  'force',
  'fresh',
  'full',
  'full-tree',
  'help',
  'if-changed',
  'inject',
  'include-archived',
  'include-remote',
  'include-visual-layouts',
  'index-status',
  'interactive',
  'interrupt',
  'join',
  'keep-open',
  'json',
  'latest-json',
  'local',
  'messages',
  'me',
  'mobile',
  'mobile-pairing',
  'no-pairing',
  'screen',
  'parent-current',
  'provision',
  'ready',
  'recipe-json',
  'refuse-public',
  'reclaim-stale-lock',
  'references',
  'relations',
  'relay',
  'remove',
  'removed',
  'reinstall',
  'restore-window',
  'return-preamble',
  'rotate',
  'run-hooks',
  'run-setup',
  'show-profile',
  'staged',
  'supervise',
  'switch',
  'tab',
  'takeover-legacy',
  'tasks',
  'text-stdin',
  'trial',
  'unread',
  'urls',
  'value-stdin',
  'wait',
  'yes'
])

function commandPathStartsAt(
  argv: readonly string[],
  tokenIndex: number,
  path: readonly string[]
): boolean {
  let cursor = tokenIndex
  for (const part of path) {
    while (argv[cursor]?.startsWith('--')) {
      const assignment = argv[cursor].slice(2)
      const flag = assignment.split('=', 1)[0]
      cursor += assignment.includes('=') || CLI_BOOLEAN_FLAGS.has(flag) ? 1 : 2
    }
    if (argv[cursor] !== part) {
      return false
    }
    cursor += 1
  }
  return true
}

export function findCliCommandIndex(
  argv: readonly string[],
  commandPaths: readonly (readonly string[])[],
  knownValueFlags: readonly string[] = []
): number {
  const startsCommandAt = (index: number): boolean =>
    commandPaths.some((path) => commandPathStartsAt(argv, index, path))

  for (let index = 0; index < argv.length;) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      return startsCommandAt(index) ? index : -1
    }

    const assignment = token.slice(2)
    const flag = assignment.split('=', 1)[0]
    const next = argv[index + 1]
    const takesNext =
      !assignment.includes('=') &&
      !CLI_BOOLEAN_FLAGS.has(flag) &&
      next !== undefined &&
      !next.startsWith('--') &&
      (knownValueFlags.includes(flag) ||
        !(startsCommandAt(index + 1) && !startsCommandAt(index + 2)))

    index += takesNext ? 2 : 1
  }
  return -1
}

/** These hand the words after them to another program or open what they name. Any other group prints its help or,
 *  when there is no such group, says so. */
const GROUPS_FOR_ANOTHER_PROGRAM: ReadonlySet<string> = new Set(['claude-teams', 'agent-teams-tmux', 'open-url'])
const HELP_WORDS: ReadonlySet<string> = new Set(['--help', '-h', '-help', 'help'])

/** The command whose help is asked for, on every level and however it is written; null when it is no such question. */
export function cliHelpPath(words: readonly string[]): string[] | null {
  const said = words.filter((word) => word !== '--json')
  const path = said[0] === 'help' ? said.slice(1) : HELP_WORDS.has(said.at(-1) ?? '') ? said.slice(0, -1) : null
  return path !== null &&
    !GROUPS_FOR_ANOTHER_PROGRAM.has(path[0] ?? '') &&
    path.every((word) => /^[a-z][a-z-]*$/.test(word))
    ? path
    : null
}
