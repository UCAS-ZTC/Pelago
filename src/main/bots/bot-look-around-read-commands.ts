// The commands that only read: what a look may run, and what needs nobody's approval in an owner's chat.

/** Read-only commands, by program then subcommand words; the subcommand must come first. Each is whole:
 *  what follows it are its own arguments, never a further subcommand, which could write; for the ones in
 *  `READS_ONLY_ALONE` that is checked. */
export const READ_COMMANDS: Record<string, readonly (readonly string[])[]> = {
  orca: [
    ['slack', 'find'],
    ['slack', 'read'],
    ['slack', 'check'],
    ['bot', 'connectors'],
    ['bot', 'tools'],
    ['bot', 'list'],
    ['bot', 'overview'],
    ['bot', 'checkup'],
    ['bot', 'runs'],
    ['bot', 'chats'],
    ['bot', 'item', 'list'],
    ['bot', 'item', 'show'],
    ['bot', 'card', 'list'],
    ['bot', 'card', 'show'],
    ['bot', 'artifact', 'list'],
    ['bot', 'artifact', 'show'],
    ['bot', 'doc', 'read'],
    ['bot', 'shared-memory', 'list'],
    ['bot', 'shared-memory', 'search'],
    ['bot', 'shared-memory', 'topic-read'],
    ['event', 'rules', 'list'],
    ['event', 'log'],
    ['event', 'trace'],
    // Its token is shown to the owner at the desktop only; the host refuses it to anybody else.
    ['event', 'webhook', 'status'],
    ['bot', 'work', 'list'],
    ['bot', 'org', 'tree'],
    ['bot', 'inspect'],
    ['bot', 'governance', 'matrix'],
    ['bot', 'dept', 'list'],
    ['bot', 'dept', 'memory-get'],
    ['bot', 'dept', 'memory-search'],
    ['bot', 'delegation', 'list'],
    ['bot', 'pipeline', 'list'],
    ['bot', 'pipeline', 'show'],
    ['bot', 'pipeline', 'runs'],
    ['bot', 'pipeline', 'status'],
    ['linear', 'issue'],
    ['linear', 'search'],
    ['linear', 'list-issues'],
    ['bot', 'suggest'],
    ['automations', 'list'],
    ['automations', 'show'],
    ['automations', 'runs'],
    ['automations', 'trigger-options'],
    // Guides that come with Pelago, printed from its own files.
    ['skills', 'list'],
    ['skills', 'get'],
    ['skills', 'installed'],
    ['bot', 'model', 'catalog'],
    ['bot', 'shared-soul', 'get'],
    ['bot', 'shared-defaults', 'get'],
    ['bot', 'shared-memory', 'history'],
    ['webhooks', 'list'],
    ['webhooks', 'show'],
    ['webhooks', 'check'],
    ['google', 'status'],
    ['plugin', 'list'],
    ['linear', 'list'],
    ['linear', 'project', 'list'],
    ['linear', 'team', 'labels'],
    ['linear', 'team', 'list'],
    ['linear', 'team', 'members'],
    ['linear', 'team', 'states'],
    ['status'],
    // The commands Pelago has, and the names of the tool servers without their addresses.
    ['agent-context'],
    ['mcp', 'list'],
    ['agent', 'installed'],
    ['agent', 'models'],
    ['host', 'list'],
    ['project', 'list'],
    ['project', 'setups'],
    ['reference', 'find'],
    ['reference', 'list'],
    ['repo', 'search-refs'],
    ['worktree', 'current'],
    ['repo', 'list'],
    ['repo', 'show'],
    ['worktree', 'show'],
    ['worktree', 'ps'],
    ['worktree', 'list']
  ],
  gh: [
    ['pr', 'view'],
    ['pr', 'list'],
    ['pr', 'status'],
    ['pr', 'checks'],
    ['pr', 'diff'],
    ['issue', 'view'],
    ['issue', 'list'],
    ['issue', 'status'],
    ['run', 'view'],
    ['run', 'list'],
    ['workflow', 'list'],
    ['workflow', 'view'],
    ['release', 'list'],
    ['release', 'view'],
    ['repo', 'view']
  ],
  git: [['log'], ['diff'], ['status'], ['branch'], ['rev-parse'], ['ls-files']]
}

/** Commands that list when they stand alone, while a word after them names one that changes something. */
export const READS_ONLY_ALONE: ReadonlySet<string> = new Set(['orca bot tools'])

/** These hand the words after them to another program or open what they name. Any other group prints its help or,
 *  when there is no such group, says so. */
const GROUPS_FOR_ANOTHER_PROGRAM: ReadonlySet<string> = new Set([
  'claude-teams',
  'agent-teams-tmux',
  'open-url'
])

/** `orca bot item --help` (with optional `--json`) or `orca help bot item`: prints help and runs nothing. */
export function asksForCliHelp(words: readonly string[]): boolean {
  const withoutJson = words.filter((word) => word !== '--json')
  const path =
    withoutJson[0] === 'help'
      ? withoutJson.slice(1)
      : withoutJson.at(-1) === '--help'
        ? withoutJson.slice(0, -1)
        : null
  return (
    path !== null &&
    (path.length === 0 || !GROUPS_FOR_ANOTHER_PROGRAM.has(path[0]!)) &&
    path.every((word) => /^[a-z][a-z-]*$/.test(word))
  )
}
