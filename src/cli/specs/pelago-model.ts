// CLI command specs for Pelago model-agnostic employee toolbox (`orca bot model ...`).
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const PELAGO_MODEL_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'model', 'catalog'],
    summary:
      'List available models, tiers, specialties, billing weights, and live health for a bot',
    usage: 'orca bot model catalog [--bot <name|id>] [--all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'all'],
    booleanFlags: ['all']
  },
  {
    path: ['bot', 'model', 'run'],
    summary:
      'Hand a part of the work to a sub-agent on another model; without --tier the department rules pick it',
    usage:
      'orca bot model run (--prompt <text> | --prompt-file <path>) [--tier economy|balanced|frontier] [--specialty coding|debugging|reasoning|writing|long_context|vision|speed|tool_use] [--agent <agent>] [--provider <id>] [--model <id>] [--effort <level>] [--cwd <path>] [--async] [--context none|summary] [--no-tools] [--escalate] [--reason <why>] [--bot <name|id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'prompt',
      'prompt-file',
      'tier',
      'specialty',
      'agent',
      'provider',
      'model',
      'effort',
      'cwd',
      'async',
      'context',
      'no-tools',
      'escalate',
      'reason',
      'bot'
    ],
    booleanFlags: ['async', 'no-tools', 'escalate']
  },
  {
    path: ['bot', 'model', 'runs'],
    summary: 'List your own model subtasks or inspect one subtask by id for progress and results',
    usage: 'orca bot model runs [--id <subtask-id>] [--status running|completed|failed|timeout|canceled] [--limit <n>] [--bot <name|id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'status', 'limit', 'bot']
  },
  {
    path: ['bot', 'model', 'stop'],
    summary: 'Cancel one of your own running async model subtasks by id',
    usage: 'orca bot model stop --id <subtask-id> [--bot <name|id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'bot']
  },
  {
    path: ['bot', 'model', 'switch'],
    summary:
      'Losslessly switch the current conversation model (or propose a permanent default change)',
    usage:
      'orca bot model switch --reason <why> [--tier economy|balanced|frontier] [--specialty <tag>] [--agent <agent>] [--provider <id>] [--model <id>] [--effort <level>] [--scope next-turn|session|default] [--no-tools] [--bot <name|id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'reason',
      'tier',
      'specialty',
      'agent',
      'provider',
      'model',
      'effort',
      'scope',
      'no-tools',
      'bot'
    ],
    booleanFlags: ['no-tools']
  }
]
