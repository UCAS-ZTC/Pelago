// CLI command specs for `pelago bot shared-memory`.
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ZTC_BOT_SHARED_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'shared-memory', 'list'],
    summary: 'Show the global shared MEMORY.md and topic files shared across all bots',
    usage: 'pelago bot shared-memory list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'shared-memory', 'add'],
    summary: 'Add a shared fact to global MEMORY.md so every bot inherits it immediately',
    usage:
      'pelago bot shared-memory add (--text <fact> | --text-file <path>) [--bot <name>] [--artifact <art_xxx>] [--spans <sp_1,sp_2>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'text', 'text-file', 'bot', 'artifact', 'spans']
  },
  {
    path: ['bot', 'shared-memory', 'forget'],
    summary: 'Remove a fact from global shared MEMORY.md (with history undo support)',
    usage: 'pelago bot shared-memory forget --fact <words> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'fact', 'bot']
  },
  {
    path: ['bot', 'shared-memory', 'search'],
    summary: 'Search shared MEMORY.md, shared memory/*.md topics and company skills',
    usage: 'pelago bot shared-memory search --query <words> [--departments] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'query', 'departments'],
    booleanFlags: ['departments'],
    notes: [
      '--departments also searches department memories: all of them for the Chief of Staff, for a manager the departments they lead, for everybody else their own.'
    ]
  },
  {
    path: ['bot', 'shared-memory', 'history'],
    summary: 'List change history entries for global shared MEMORY.md',
    usage: 'pelago bot shared-memory history [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'shared-memory', 'undo'],
    summary: 'Revert a shared MEMORY.md change by its history entry ID',
    usage: 'pelago bot shared-memory undo --id <history-id> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'reason']
  },
  {
    path: ['bot', 'shared-memory', 'topic-read'],
    summary: 'Read a shared memory topic file from ~/.orca/bots/_shared/memory/',
    usage: 'pelago bot shared-memory topic-read <name.md> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name'],
    positionalArgs: ['name']
  },
  {
    path: ['bot', 'shared-memory', 'topic-write'],
    summary: 'Write a shared memory topic file in ~/.orca/bots/_shared/memory/',
    usage:
      'pelago bot shared-memory topic-write <name.md> (--text <content> | --text-file <path>) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'text', 'text-file'],
    positionalArgs: ['name']
  },
  {
    path: ['bot', 'shared-memory', 'topic-delete'],
    summary: 'Delete a shared memory topic file from ~/.orca/bots/_shared/memory/',
    usage: 'pelago bot shared-memory topic-delete <name.md> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'reason'],
    positionalArgs: ['name']
  }
]
