// CLI command specs for `bot artifact` (extract, 0-token verify, list, show, remove).
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { CLAIMS_FORMAT_NOTES } from '../bots/pelago-artifact-claims-format'
import type { CommandSpec } from '../discovery/command-spec'

export const PELAGO_ARTIFACT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'artifact', 'extract'],
    summary:
      'Extract source-grounded structured facts with exact character offsets via Model Routing Center + WordAligner',
    usage:
      'orca bot artifact extract (--file <path> | --text <str>) --instructions <prompt> [--title <str>] [--classes <a,b>] [--strict] [--passes 1|2] [--model <spec>] [--worktree <id>] [--task <id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'file',
      'text',
      'title',
      'source-label',
      'instructions',
      'classes',
      'strict',
      'passes',
      'model',
      'worktree',
      'task'
    ],
    booleanFlags: ['strict']
  },
  {
    path: ['bot', 'artifact', 'verify'],
    summary:
      'Zero-token deterministic alignment of extracted claims against a source file or text (usable by all 24 harnesses)',
    usage:
      'orca bot artifact verify --title <str> (--file <path> | --text <str>) (--claims-file <path|-> | --claims-json <json>) [--strict] [--summary <str>] [--worktree <id>] [--task <id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'title',
      'file',
      'text',
      'source-label',
      'claims-file',
      'claims-json',
      'strict',
      'summary',
      'worktree',
      'task'
    ],
    booleanFlags: ['strict'],
    notes: [
      ...CLAIMS_FORMAT_NOTES,
      'A claim is not grounded when a number, a unit, a negation or an opposite (above/below, agreed/refused) differs from the source, and the result names both words. The same value or unit written another way (5 or five, kg or kilograms) is fine.',
      '--claims-file - reads the claims from standard input.'
    ],
    examples: [
      'orca bot artifact verify --title "Team facts" --file report.md --claims-file claims.json'
    ]
  },
  {
    path: ['bot', 'artifact', 'list'],
    summary: 'List verified artifacts with grounding rates and verdicts',
    usage:
      'orca bot artifact list [--bot <name>] [--task <id>] [--verdict verified|partial|ungrounded|unverified] [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'task', 'verdict', 'limit']
  },
  {
    path: ['bot', 'artifact', 'show'],
    summary: 'Show full details and character-offset grounding spans of a verified artifact',
    usage: 'orca bot artifact show <artifact-id> [--freshness] [--no-snapshot] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'artifact-id', 'freshness', 'no-snapshot'],
    booleanFlags: ['freshness', 'no-snapshot'],
    positionalArgs: ['artifact-id']
  },
  {
    path: ['bot', 'artifact', 'remove'],
    aliases: [['bot', 'artifact', 'rm']],
    summary: 'Remove a verified artifact and its memory provenance links',
    usage: 'orca bot artifact remove <artifact-id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'artifact-id'],
    positionalArgs: ['artifact-id']
  }
]
