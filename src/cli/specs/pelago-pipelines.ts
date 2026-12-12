// CLI command specs for `bot pipeline` (SOP pipelines, runs, controls, and model-swap eval).
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const PELAGO_PIPELINE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'pipeline', 'list'],
    summary: 'List declarative SOP pipelines configured on this host',
    usage: 'orca bot pipeline list [--enabled] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'enabled'],
    booleanFlags: ['enabled']
  },
  {
    path: ['bot', 'pipeline', 'show'],
    summary: 'Show a pipeline definition including steps, 0-token gates, and guardrails',
    usage: 'orca bot pipeline show <pipeline-id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'upsert'],
    summary: 'Create or update an SOP pipeline definition from JSON file or stdin',
    usage: 'orca bot pipeline upsert --file <path|-> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'file', 'reason']
  },
  {
    path: ['bot', 'pipeline', 'remove'],
    aliases: [['bot', 'pipeline', 'rm']],
    summary: 'Delete an SOP pipeline definition',
    usage: 'orca bot pipeline remove <pipeline-id> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id', 'reason'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'run'],
    summary: 'Trigger an SOP pipeline run asynchronously (or block with --wait)',
    usage:
      'orca bot pipeline run <pipeline-id> [--input <json> | --input-file <path|->] [--worktree <id>] [--dry-run-sinks] [--wait] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'pipeline-id',
      'input',
      'input-file',
      'worktree',
      'dry-run-sinks',
      'wait'
    ],
    booleanFlags: ['dry-run-sinks', 'wait'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'runs'],
    summary: 'List recent SOP pipeline runs and their PelagoTaskState statuses',
    usage: 'orca bot pipeline runs [--pipeline <id>] [--status <state>] [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline', 'status', 'limit']
  },
  {
    path: ['bot', 'pipeline', 'status'],
    summary: 'Inspect a pipeline run, its step executions, and optional trajectory events',
    usage: 'orca bot pipeline status <run-id> [--trajectory] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'run-id', 'trajectory'],
    booleanFlags: ['trajectory'],
    positionalArgs: ['run-id']
  },
  {
    path: ['bot', 'pipeline', 'pause'],
    summary: 'Pause a running pipeline at the next step boundary (or immediately with --interrupt)',
    usage: 'orca bot pipeline pause <run-id> [--interrupt] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'run-id', 'interrupt'],
    booleanFlags: ['interrupt'],
    positionalArgs: ['run-id']
  },
  {
    path: ['bot', 'pipeline', 'resume'],
    summary: 'Resume a paused pipeline run with optional rework feedback note',
    usage: 'orca bot pipeline resume <run-id> [--note <str>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'run-id', 'note'],
    positionalArgs: ['run-id']
  },
  {
    path: ['bot', 'pipeline', 'cancel'],
    summary: 'Cancel an active or paused pipeline run',
    usage: 'orca bot pipeline cancel <run-id> [--reason <str>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'run-id', 'reason'],
    positionalArgs: ['run-id']
  },
  {
    path: ['bot', 'pipeline', 'compare'],
    summary: 'Replay 1-5 baseline runs under an alternate model tier/spec in dry-run sandbox',
    usage:
      'orca bot pipeline compare <pipeline-id> --runs <id1,id2> (--tier economy|balanced|frontier | --model <provider@model>) [--step <nodeId>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id', 'runs', 'tier', 'model', 'step'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'schedule'],
    summary: 'Set or clear a zero-idle cron schedule for an SOP pipeline',
    usage:
      'orca bot pipeline schedule <pipeline-id> (--cron <expr|@daily|@weekdays> [--tz <iana>] | --off) [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id', 'cron', 'tz', 'off', 'reason'],
    booleanFlags: ['off'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'eval-apply'],
    summary:
      'Apply a completed Model-Swap eval report back to the pipeline definition (owner-only)',
    usage: 'orca bot pipeline eval-apply <eval-id> [--steps <id1,id2>] [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'eval-id', 'steps', 'reason'],
    positionalArgs: ['eval-id']
  }
]
