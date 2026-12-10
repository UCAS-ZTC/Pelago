// CLI command specs for `orca bot shared-memory`.
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ZTC_BOT_SHARED_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'shared-memory', 'list'],
    summary: 'Show the global shared MEMORY.md and topic files shared across all bots',
    usage: 'orca bot shared-memory list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'shared-memory', 'add'],
    summary: 'Add a shared fact to global MEMORY.md so every bot inherits it immediately',
    usage:
      'orca bot shared-memory add (--text <fact> | --text-file <path>) [--bot <name>] [--artifact <art_xxx>] [--spans <sp_1,sp_2>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'text', 'text-file', 'bot', 'artifact', 'spans']
  },
  {
    path: ['bot', 'shared-memory', 'forget'],
    summary: 'Remove a fact from global shared MEMORY.md (with history undo support)',
    usage: 'orca bot shared-memory forget --fact <words> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'fact', 'bot']
  },
  {
    path: ['bot', 'shared-memory', 'search'],
    summary: 'Search global shared MEMORY.md and shared memory/*.md topics',
    usage: 'orca bot shared-memory search --query <words> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'query']
  },
  {
    path: ['bot', 'shared-memory', 'topic-read'],
    summary: 'Read a shared memory topic file from ~/.orca/bots/_shared/memory/',
    usage: 'orca bot shared-memory topic-read <name.md> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name'],
    positionalArgs: ['name']
  },
  {
    path: ['bot', 'shared-memory', 'topic-write'],
    summary: 'Write a shared memory topic file in ~/.orca/bots/_shared/memory/',
    usage:
      'orca bot shared-memory topic-write <name.md> (--text <content> | --text-file <path>) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'text', 'text-file'],
    positionalArgs: ['name']
  }
]
