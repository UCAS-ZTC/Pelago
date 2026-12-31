// CLI command specs for `orca event` and `orca bot return`.
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { ZTC_BUILT_IN_EVENT_TYPES } from '../../shared/ztc-events/ztc-event-types'
import type { CommandSpec } from '../discovery/command-spec'

export const ZTC_EVENT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'return'],
    summary:
      'Record an explicit JSON return value for the current bot turn/automation so event rules route on it',
    usage: 'orca bot return (--data <json> | --file <path|->) [--run-id <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'data', 'json-payload', 'file', 'run-id']
  },
  {
    path: ['bot', 'run-result'],
    summary: 'Report the outcome of the active scheduled or event-triggered automation run',
    usage:
      'pelago bot run-result --result done|nothing|needs-owner --summary <one-liner> [--needs <what owner must do>] [--deliverable <path>] [--run-id <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'result', 'summary', 'needs', 'deliverable', 'run-id'],
    repeatableFlags: ['deliverable']
  },
  {
    path: ['event', 'emit'],
    summary: 'Emit a structured event into the ZTC result-driven event engine',
    usage:
      'orca event emit <type> [--payload <json> | --file <path|->] [--result <json>] [--subject <str>] [--correlation-id <id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'type',
      'payload',
      'result',
      'file',
      'subject',
      'correlation-id'
    ],
    positionalArgs: ['type']
  },
  {
    path: ['event', 'rules', 'list'],
    summary: 'List result-driven event rules',
    usage: 'orca event rules list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['event', 'rules', 'upsert'],
    summary: 'Create or update an event routing rule using inline flags (recommended)',
    usage:
      'orca event rules upsert --name <str> --on <types> --wake-bot <bot|$manager|$chief> --prompt <tpl> [--description <str>] [--when <path=val>] [--id <id>] [--cooldown <seconds>] [--reason <why>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'file',
      'id',
      'name',
      'description',
      'on',
      'wake-bot',
      'prompt',
      'when',
      'cooldown',
      'reason'
    ],
    notes: [
      'Prefer inline flags (`--name`, `--on`, `--wake-bot`, `--prompt`, `--description`, `--when`) rather than `--file`.',
      `Built-in event types: ${ZTC_BUILT_IN_EVENT_TYPES.join(', ')}.`,
      'A new rule waits 30 seconds before it runs again for the same subject; events in between are recorded with the reason, but nothing is done. Events that name no subject share one wait per event type, so give each matter its own --subject when you emit it.',
      '--cooldown <seconds> sets another wait (0 for none, 86400 at most); in a JSON file it is "cooldownMs", in milliseconds. Updating a rule without it keeps the wait the rule has.'
    ]
  },
  {
    path: ['event', 'rules', 'toggle'],
    summary: 'Enable or disable an event rule (and reset its circuit breaker)',
    usage: 'orca event rules toggle <id> --enabled true|false [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'enabled', 'reason'],
    positionalArgs: ['id']
  },
  {
    path: ['event', 'rules', 'remove'],
    summary: 'Delete an event rule',
    usage: 'orca event rules remove <id> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'reason'],
    positionalArgs: ['id']
  },
  {
    path: ['event', 'log'],
    summary: 'List recent events recorded by the event engine',
    usage: 'orca event log [--type <type>] [--correlation-id <id>] [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'type', 'correlation-id', 'limit']
  },
  {
    path: ['event', 'trace'],
    summary: 'Show the full causal event and dispatch trace for a correlation id',
    usage: 'orca event trace <correlation-id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'correlation-id'],
    positionalArgs: ['correlation-id']
  },
  {
    path: ['event', 'replay'],
    summary: 'Replay a historical event from the event log',
    usage: 'orca event replay <event-id> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'event-id', 'reason'],
    positionalArgs: ['event-id']
  },
  {
    path: ['event', 'webhook', 'status'],
    summary: 'Show local loopback webhook listener status (and optionally reveal its bearer token)',
    usage: 'orca event webhook status [--reveal-token] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'reveal-token'],
    booleanFlags: ['reveal-token']
  },
  {
    path: ['event', 'webhook', 'enable'],
    summary: 'Enable the local loopback webhook listener on 127.0.0.1',
    usage: 'orca event webhook enable [--port <port>] [--rotate-token] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'port', 'rotate-token'],
    booleanFlags: ['rotate-token']
  },
  {
    path: ['event', 'webhook', 'disable'],
    summary: 'Disable the local loopback webhook listener',
    usage: 'orca event webhook disable [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  }
]
