import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../specs/pelago-employee-tools'
import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const BOT_HANDLER_GROUPS: HandlerGroup[] = [
  {
    name: 'bot',
    keys: ['bot list', 'bot chats', 'bot chats open', 'bot new-chat', 'bot memory forget'],
    load: async () => (await import('./bot.js')).BOT_HANDLERS
  },
  {
    name: 'bot-create',
    keys: ['bot create'],
    load: async () => (await import('./bot-create.js')).BOT_CREATE_HANDLERS
  },
  {
    name: 'bot-look-around',
    keys: ['bot suggest', 'bot look-around set'],
    load: async () => (await import('./bot-look-around.js')).BOT_LOOK_AROUND_HANDLERS
  },
  {
    name: 'bot-work',
    keys: ['bot work list', 'bot work forget'],
    load: async () => (await import('./bot-work.js')).BOT_WORK_HANDLERS
  },
  {
    name: 'bot-items',
    keys: [
      'bot item add',
      'bot item set',
      'bot item comment',
      'bot item done',
      'bot item cancel',
      'bot item link',
      'bot item list',
      'bot item show'
    ],
    load: async () => (await import('./bot-items.js')).BOT_ITEM_HANDLERS
  },
  {
    name: 'bot-import',
    keys: ['bot import sources', 'bot import read', 'bot import plan', 'bot import done'],
    load: async () => (await import('./bot-import.js')).BOT_IMPORT_HANDLERS
  },
  {
    name: 'bot-tools',
    keys: ['bot tools', 'bot tools add', 'bot tools rm', 'bot tools connect', 'bot tools host-mcp'],
    load: async () => (await import('./bot-tools.js')).BOT_TOOLS_HANDLERS
  },
  {
    name: 'bot-shared-memory',
    keys: [
      'bot shared-memory list',
      'bot shared-memory add',
      'bot shared-memory forget',
      'bot shared-memory search',
      'bot shared-memory history',
      'bot shared-memory undo',
      'bot shared-memory topic-read',
      'bot shared-memory topic-write',
      'bot shared-memory topic-delete'
    ],
    load: async () => (await import('./ztc-shared-memory.js')).ZTC_BOT_SHARED_MEMORY_HANDLERS
  },
  {
    name: 'pelago-governance',
    keys: [
      'bot shared-soul get',
      'bot shared-soul set',
      'bot shared-defaults get',
      'bot shared-defaults set',
      'bot org tree',
      'bot org assign',
      'bot configure'
    ],
    load: async () => (await import('./pelago-governance.js')).PELAGO_GOVERNANCE_HANDLERS
  },
  {
    name: 'pelago-subordinate',
    keys: ['bot inspect', 'bot memory-write', 'bot skill-write', 'bot governance matrix'],
    load: async () => (await import('./pelago-subordinate-cli.js')).PELAGO_SUBORDINATE_CLI_HANDLERS
  },
  {
    name: 'pelago-employee-tools',
    keys: PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.map(({ path }) => path.join(' ')),
    load: async () => (await import('./pelago-employee-tools.js')).PELAGO_EMPLOYEE_TOOL_HANDLERS
  },
  {
    name: 'pelago-departments',
    keys: [
      'bot dept list',
      'bot dept create',
      'bot dept update',
      'bot dept delete',
      'bot dept assign',
      'bot dept sync-channel',
      'bot dept memory-get',
      'bot dept memory-set',
      'bot dept memory-add',
      'bot dept memory-forget',
      'bot dept memory-search'
    ],
    load: async () => (await import('./pelago-departments.js')).PELAGO_DEPARTMENT_HANDLERS
  },
  {
    name: 'pelago-delegation',
    keys: [
      'bot dispatch',
      'bot report',
      'bot escalate',
      'bot delegation list',
      'bot delegation accept',
      'bot delegation reject',
      'bot delegation cancel'
    ],
    load: async () => (await import('./pelago-delegation.js')).PELAGO_DELEGATION_HANDLERS
  },
  {
    name: 'pelago-model',
    keys: ['bot model catalog', 'bot model run', 'bot model runs', 'bot model stop', 'bot model switch'],
    load: async () => (await import('./pelago-model.js')).PELAGO_MODEL_HANDLERS
  },
  {
    name: 'pelago-artifacts',
    keys: [
      'bot artifact extract',
      'bot artifact verify',
      'bot artifact list',
      'bot artifact show',
      'bot artifact remove'
    ],
    load: async () => (await import('./pelago-artifacts.js')).PELAGO_ARTIFACT_HANDLERS
  },
  {
    name: 'pelago-pipelines',
    keys: [
      'bot pipeline list',
      'bot pipeline show',
      'bot pipeline create',
      'bot pipeline confirm',
      'bot pipeline try',
      'bot pipeline discard',
      'bot pipeline tools',
      'bot pipeline upsert',
      'bot pipeline remove',
      'bot pipeline run',
      'bot pipeline runs',
      'bot pipeline status',
      'bot pipeline pause',
      'bot pipeline resume',
      'bot pipeline cancel',
      'bot pipeline compare',
      'bot pipeline schedule',
      'bot pipeline eval-apply'
    ],
    load: async () => (await import('./pelago-pipelines.js')).PELAGO_PIPELINE_HANDLERS
  },
  {
    name: 'bot-cards',
    keys: [
      'bot card list',
      'bot card show',
      'bot card upsert',
      'bot card patch',
      'bot card remove'
    ],
    load: async () => (await import('./ztc-cards.js')).ZTC_BOT_CARD_HANDLERS
  },
  {
    name: 'ztc-events',
    keys: [
      'bot return',
      'event emit',
      'event rules list',
      'event rules upsert',
      'event rules toggle',
      'event rules remove',
      'event log',
      'event trace',
      'event replay',
      'event webhook status',
      'event webhook enable',
      'event webhook disable'
    ],
    load: async () => (await import('./ztc-events.js')).ZTC_EVENT_HANDLERS
  },
  {
    name: 'webhooks',
    keys: ['webhooks list', 'webhooks show', 'webhooks calls', 'webhooks check'],
    load: async () => (await import('../webhooks/webhooks.js')).WEBHOOK_HANDLERS
  },
  {
    name: 'bot-reply',
    keys: ['bot reply'],
    load: async () => (await import('./bot-reply.js')).BOT_REPLY_HANDLERS
  },
  {
    name: 'bot-connectors',
    keys: ['bot connectors'],
    load: async () => (await import('./bot-connectors.js')).BOT_CONNECTORS_HANDLERS
  },
  {
    name: 'bot-google-setup',
    keys: [
      'bot google-setup show',
      'bot google-setup start',
      'bot google-setup step',
      'bot google-setup need-user',
      'bot google-setup set',
      'bot google-setup answer',
      'bot google-setup done',
      'bot google-setup fail'
    ],
    load: async () => (await import('./bot-google-setup.js')).BOT_GOOGLE_SETUP_HANDLERS
  },
  {
    name: 'bot-composio',
    keys: ['bot composio setup', 'bot composio events'],
    load: async () => (await import('./bot-composio.js')).BOT_COMPOSIO_HANDLERS
  },
  {
    name: 'google',
    keys: [
      'google status',
      'google client import',
      'google client export',
      'google connect',
      'google disconnect',
      'google bot'
    ],
    load: async () => (await import('../google/google.js')).GOOGLE_HANDLERS
  },
  {
    name: 'google-default',
    keys: ['google default'],
    load: async () => (await import('../google/google-default-account.js')).GOOGLE_DEFAULT_HANDLERS
  },
  {
    name: 'google-read',
    keys: ['gmail search', 'gmail read', 'calendar list', 'calendar get', 'contacts find'],
    load: async () => (await import('../google/google-read.js')).GOOGLE_READ_HANDLERS
  },
  {
    name: 'google-files',
    keys: [
      'drive search',
      'drive list',
      'drive read',
      'drive upload',
      'drive mkdir',
      'drive move',
      'drive share',
      'docs read',
      'docs create',
      'docs append',
      'docs replace',
      'docs comment',
      'sheets create',
      'sheets read',
      'sheets write',
      'sheets append',
      'sheets upsert'
    ],
    load: async () => (await import('../google/google-files.js')).GOOGLE_FILES_HANDLERS
  },
  {
    name: 'google-write',
    keys: [
      'gmail draft',
      'gmail send',
      'gmail archive',
      'gmail label',
      'gmail mark-read',
      'calendar create',
      'calendar update',
      'calendar delete',
      'calendar respond',
      'calendar suggest-time'
    ],
    load: async () => (await import('../google/google-write.js')).GOOGLE_WRITE_HANDLERS
  },
  {
    name: 'slack',
    keys: [
      'slack find',
      'slack check',
      'slack read',
      'slack post',
      'slack react',
      'slack edit',
      'slack delete',
      'slack pin',
      'slack canvas',
      'slack list',
      'slack scheduled',
      'slack attach'
    ],
    load: async () => (await import('../slack/slack.js')).SLACK_HANDLERS
  }
]
