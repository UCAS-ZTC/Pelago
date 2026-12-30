// CLI command specs for `bot pipeline` (SOP pipelines, runs, controls, and model-swap eval).
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { smallestPipelineDefinition } from '../../shared/ztc-bots/pelago-workflow-examples'
import type { CommandSpec } from '../discovery/command-spec'

export const PELAGO_PIPELINE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'pipeline', 'list'],
    aliases: [['pipeline', 'list']],
    summary: 'List declarative SOP pipelines configured on this host',
    usage: 'orca bot pipeline list [--enabled] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'enabled'],
    booleanFlags: ['enabled']
  },
  {
    path: ['bot', 'pipeline', 'show'],
    aliases: [['pipeline', 'show']],
    summary: 'Show a pipeline definition including steps, 0-token gates, and guardrails',
    usage: 'orca bot pipeline show <pipeline-id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'upsert'],
    summary: 'Create or update a workflow from its full definition (branches, parallel steps, commands)',
    usage: 'orca bot pipeline upsert --file <path|-> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'file', 'reason'],
    notes: [
      'For steps one after another, checks and a schedule use `orca bot pipeline create` instead.',
      `The smallest definition that runs: ${JSON.stringify(smallestPipelineDefinition())}`,
      'What an employee saves waits for the owner as a plan.'
    ]
  },
  {
    path: ['bot', 'pipeline', 'create'],
    summary: 'Hand in the whole plan of a workflow, new or changed; it waits for the owner’s yes',
    usage: 'orca bot pipeline create (--file <path|-> | --example) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'file', 'example'],
    booleanFlags: ['example'],
    notes: [
      '`--example` prints a small whole plan to start from.',
      'To change a plan or workflow of yours, add its "pipeline_id".'
    ]
  },
  {
    path: ['bot', 'pipeline', 'confirm'],
    summary: 'Switch a waiting plan on; an employee only after the owner said yes to it in the chat',
    usage: 'orca bot pipeline confirm <pipeline-id> --revision <n> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id', 'revision'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'try'],
    summary: 'Run a waiting plan once without switching it on, after the owner asked for it',
    usage: 'orca bot pipeline try <pipeline-id> --revision <n> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id', 'revision'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'discard'],
    summary: 'Drop a waiting plan',
    usage: 'orca bot pipeline discard <pipeline-id> --revision <n> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'pipeline-id', 'revision'],
    positionalArgs: ['pipeline-id']
  },
  {
    path: ['bot', 'pipeline', 'tools'],
    summary: 'Show the tools the owner added that an employee can use, with what each can do',
    usage: 'orca bot pipeline tools <employee> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'employee'],
    positionalArgs: ['employee']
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
