// CLI command specs for `orca bot card` (Hark-style live interactive dashboard cards).
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { BOT_CARD_UPSERT_EXAMPLE_JSON } from '../../shared/ztc-cards/ztc-card-validation-error'
import type { CommandSpec } from '../discovery/command-spec'

export const ZTC_BOT_CARDS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'card', 'list'],
    summary: 'List live interactive dashboard cards (shared and per-bot)',
    usage: 'orca bot card list [--bot <name>] [--shared] [--tag <tag>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'shared', 'tag'],
    booleanFlags: ['shared']
  },
  {
    path: ['bot', 'card', 'show'],
    summary: 'Show the full JSON definition of a live dashboard card',
    usage: 'orca bot card show <card-id> [--bot <name>] [--shared] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'card-id', 'bot', 'shared'],
    booleanFlags: ['shared'],
    positionalArgs: ['card-id']
  },
  {
    path: ['bot', 'card', 'upsert'],
    summary:
      'Create or update a live interactive dashboard card (charts, tables, metrics, markdown, drill-downs)',
    usage:
      'orca bot card upsert <card-id> (--file <path|-> | --title <title> [--markdown <md>]) [--bot <name>] [--shared] [--subtitle <s>] [--status neutral|info|ok|warn|error|running] [--span 1|2|full] [--tag <tags>] [--pin] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'card-id',
      'file',
      'title',
      'subtitle',
      'markdown',
      'status',
      'span',
      'tag',
      'pin',
      'bot',
      'shared'
    ],
    booleanFlags: ['pin', 'shared'],
    examples: [
      `echo '${BOT_CARD_UPSERT_EXAMPLE_JSON}' | pelago bot card upsert weekly-kpi --file -`
    ],
    positionalArgs: ['card-id']
  },
  {
    path: ['bot', 'card', 'patch'],
    summary:
      'Append or update one chart data point (with optional clickable drill-down detail) on an existing card',
    usage:
      'orca bot card patch <card-id> --series <id> --x <label> --y <num> [--series-name <name>] [--block <id>] [--label <text>] [--detail-title <t>] [--detail-text <md>] [--detail-file <path|->] [--status <st>] [--subtitle <s>] [--max-points <n>] [--create-chart] [--bot <name>] [--shared] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'card-id',
      'series',
      'series-name',
      'block',
      'x',
      'y',
      'value',
      'label',
      'detail-title',
      'detail-text',
      'detail-file',
      'status',
      'subtitle',
      'max-points',
      'create-chart',
      'bot',
      'shared'
    ],
    booleanFlags: ['shared', 'create-chart'],
    notes: [
      'The card needs a chart. With --create-chart, a card that has none (or none named by --block) gets a line chart with this first point; without it nothing is added. A chart that is already there is used as it is.'
    ],
    positionalArgs: ['card-id']
  },
  {
    path: ['bot', 'card', 'remove'],
    summary: 'Remove a live dashboard card',
    usage: 'orca bot card remove <card-id> [--bot <name>] [--shared] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'card-id', 'bot', 'shared'],
    booleanFlags: ['shared'],
    positionalArgs: ['card-id']
  }
]
