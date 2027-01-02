// CLI command specs for Pelago governance (shared-soul, shared-defaults, org, configure) and delegations.
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'
import { PELAGO_ORG_QUESTION_SPECS } from './pelago-org-questions'

export const PELAGO_ORG_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'shared-soul', 'get'],
    summary: 'Read global shared instructions (~/.orca/bots/_shared/SOUL.md)',
    usage: 'pelago bot shared-soul get [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'shared-soul', 'set'],
    summary: 'Update or append to global shared instructions (~/.orca/bots/_shared/SOUL.md)',
    usage:
      'pelago bot shared-soul set (--text <md> | --text-file <path> | --append <md>) [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'text', 'text-file', 'append', 'reason']
  },
  {
    path: ['bot', 'shared-defaults', 'get'],
    summary: 'Read global new-bot default settings (~/.orca/bots/_shared/defaults.json)',
    usage: 'pelago bot shared-defaults get [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'shared-defaults', 'set'],
    summary: 'Update global shared bot defaults',
    usage:
      'pelago bot shared-defaults set [--agent <agent|none>] [--permission-mode <mode|none>] [--inherit-soul true|false] [--inherit-memory true|false] [--inherit-skills true|false] [--team-roster true|false] [--host-mcp true|false] [--google true|false] [--web-access true|false] [--link-all-projects true|false] [--delegation-timeout <1..1440>] [--chief-group-triage true|false] [--digest-mode ai|zero_token] [--daily-digest true|false] [--daily-digest-time <HH:MM>] [--weekly-digest true|false] [--weekly-digest-day <0..6>] [--weekly-digest-time <HH:MM>] [--skill <company skill> --skill-for <everyone | departments or employees, comma-separated>] [--reason <why>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS, 'agent', 'permission-mode', 'inherit-soul', 'inherit-memory',
      'inherit-skills', 'team-roster', 'host-mcp', 'google', 'web-access', 'link-all-projects',
      'delegation-timeout', 'chief-group-triage', 'digest-mode', 'daily-digest',
      'daily-digest-time', 'weekly-digest', 'weekly-digest-day', 'weekly-digest-time',
      'skill', 'skill-for', 'reason'
    ]
  },
  {
    path: ['bot', 'org', 'tree'],
    summary: 'Show the Pelago hierarchical organization tree and governance policy',
    usage: 'pelago bot org tree [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'org', 'assign'],
    summary:
      'Assign a bot role, reporting manager, title, level, or department in the organization tree',
    usage:
      'pelago bot org assign --bot <name|id> [--role chief|lead|member] [--manager <name|owner|none>] [--title <str>] [--level <str>] [--dept <name|id|none>] [--department <str>] [--reason <why>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'role',
      'manager',
      'title',
      'level',
      'dept',
      'department',
      'reason'
    ]
  },
  {
    path: ['bot', 'dept', 'list'],
    summary: 'List Pelago organization departments and hierarchy tree',
    usage: 'pelago bot dept list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'dept', 'create'],
    summary: 'Create a Pelago department (auto-syncs department channel when >=2 members)',
    usage:
      'pelago bot dept create --name <str> [--id <slug>] [--kind office|division|department|squad|custom] [--kind-label <str>] [--parent <name|id>] [--head <bot>] [--members <b1,b2>] [--charter <str>] [--auto-sync true|false] [--reason <why>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'name',
      'id',
      'kind',
      'kind-label',
      'parent',
      'head',
      'members',
      'charter',
      'auto-sync',
      'reason'
    ]
  },
  {
    path: ['bot', 'dept', 'update'],
    summary: 'Update a Pelago department name, kind, parent, head, charter, or channel sync',
    usage:
      'pelago bot dept update --dept <name|id> [--name <str>] [--kind office|division|department|squad|custom] [--kind-label <str>] [--parent <name|id|none>] [--head <bot|none>] [--charter <str>] [--auto-sync true|false] [--reason <why>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'dept',
      'name',
      'kind',
      'kind-label',
      'parent',
      'head',
      'charter',
      'auto-sync',
      'reason'
    ]
  },
  {
    path: ['bot', 'dept', 'delete'],
    summary: 'Delete a Pelago department (promotes child departments upward)',
    usage: 'pelago bot dept delete --dept <name|id> [--delete-channel] [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept', 'delete-channel', 'reason'],
    booleanFlags: ['delete-channel']
  },
  {
    path: ['bot', 'dept', 'assign'],
    summary: 'Assign one or more bots to a Pelago department (or none to unassign)',
    usage:
      'pelago bot dept assign --dept <name|id|none> --bots <b1,b2> [--follow-line true|false] [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept', 'bots', 'follow-line', 'reason']
  },
  {
    path: ['bot', 'dept', 'sync-channel'],
    summary: 'Force-sync a Pelago department with its linked multi-bot collaboration channel',
    usage: 'pelago bot dept sync-channel --dept <name|id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept']
  },
  {
    path: ['bot', 'dept', 'memory-get'],
    summary: 'Read a department shared MEMORY.md (~/.orca/bots/_departments/<deptId>/MEMORY.md)',
    usage: 'pelago bot dept memory-get --dept <name|id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept']
  },
  {
    path: ['bot', 'dept', 'memory-set'],
    summary: 'Update or append to a department shared MEMORY.md',
    usage:
      'pelago bot dept memory-set --dept <name|id> (--text <md> | --text-file <path> | --append <md>) [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept', 'text', 'text-file', 'append', 'reason']
  },
  {
    path: ['bot', 'dept', 'memory-add'],
    summary: 'Add one fact to a department shared MEMORY.md',
    usage: 'pelago bot dept memory-add --dept <name|id> (--text <fact> | --text-file <path>) [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept', 'text', 'text-file', 'reason']
  },
  {
    path: ['bot', 'dept', 'memory-forget'],
    summary: 'Remove a fact from a department shared MEMORY.md',
    usage: 'pelago bot dept memory-forget --dept <name|id> --fact <words> [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept', 'fact', 'reason']
  },
  {
    path: ['bot', 'dept', 'memory-search'],
    summary: 'Search facts inside a department shared MEMORY.md',
    usage: 'pelago bot dept memory-search --dept <name|id> --query <words> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dept', 'query']
  },
  {
    path: ['bot', 'inspect'],
    summary:
      'Inspect a bot profile, SOUL.md, scrubbed private memory, and private skills (self or subordinate)',
    usage:
      'pelago bot inspect --bot <name|id> [--include-memory] [--include-skills] [--no-memory] [--no-skills] [--skill <slug>] [--topic <slug>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'include-memory',
      'include-skills',
      'no-memory',
      'no-skills',
      'skill',
      'topic'
    ],
    booleanFlags: ['include-memory', 'include-skills', 'no-memory', 'no-skills']
  },
  {
    path: ['bot', 'configure'],
    summary:
      'Configure or stage updates to a subordinate bot agent, model, SOUL.md, description, shared inheritance, or paused state',
    usage:
      'pelago bot configure [<name|id>] [--bot <name|id>] [--agent <agent>] [--model <model|none>] [--soul <md> | --soul-file <path> | --append-soul <md>] [--description <str>] [--inherit-soul true|false] [--inherit-memory true|false] [--inherit-skills true|false] [--paused true|false] [--reason <why>] [--dry-run] [--json]',
    positionalArgs: ['bot'],
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'agent',
      'model',
      'soul',
      'soul-file',
      'append-soul',
      'description',
      'inherit-soul',
      'inherit-memory',
      'inherit-skills',
      'paused',
      'reason',
      'dry-run'
    ],
    booleanFlags: ['dry-run']
  },
  {
    path: ['bot', 'memory-write'],
    summary: 'Stage or apply an update to a subordinate bot private MEMORY.md or memory/<topic>.md',
    usage:
      'pelago bot memory-write --bot <name|id> (--text <md> | --append <md> | --text-file <path>) [--topic <slug>] [--reason <why>] [--dry-run] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'text', 'append', 'text-file', 'topic', 'reason', 'dry-run'],
    booleanFlags: ['dry-run']
  },
  {
    path: ['bot', 'skill-write'],
    summary: 'Stage or apply an update to a subordinate bot private skills/<slug>/SKILL.md',
    usage:
      'pelago bot skill-write --bot <name|id> --skill <slug> (--text <md> | --text-file <path>) [--reason <why>] [--dry-run] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'skill', 'text', 'text-file', 'reason', 'dry-run'],
    booleanFlags: ['dry-run']
  },
  {
    path: ['bot', 'governance', 'matrix'],
    summary: 'Inspect the live explainable governance permission matrix for the caller or a subordinate bot',
    usage: 'pelago bot governance matrix [--bot <name|id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot']
  },
  {
    path: ['bot', 'dispatch'],
    summary: 'Dispatch a top-down directive from a superior bot (or owner) to a subordinate',
    usage:
      'pelago bot dispatch --to <subordinate|dept:Name> --title <str> (--body <str> | --body-file <path>) [--criteria <str> | --criteria-file <path>] [--files <path1,path2>] [--batch <id>] [--expected-count <n>] [--after <D-xxx|title>]... [--parent <D-xxx>] [--notify each|batch_all|fail_fast_cancel] [--grant manage_own_rules,manage_own_soul] [--tier economy|balanced|frontier] [--specialty <tag>] [--timeout <5..240>] [--max-revisions <1..10>] [--json]',
    notes: [
      'The order you work from goes along word for word, with its files; do not write its requirements again, what you retell changes. In --body say what this employee should achieve and why, and what you found out, decided or are unsure of; how to do it is theirs to judge.',
      '--after names a task you handed out that this one builds on: it begins by itself when that one is handed in, and the result and files go straight to this employee.'
    ],
    repeatableFlags: ['after'],
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'to',
      'title',
      'body', 'body-file', 'criteria', 'criteria-file',
      'files',
      'batch',
      'expected-count',
      'after',
      'parent',
      'notify',
      'grant',
      'tier',
      'specialty',
      'timeout', 'timeout-minutes', 'max-revisions'
    ],
    hiddenFlags: ['timeout-minutes']
  },
  {
    path: ['bot', 'report'],
    summary: 'Report structured completion of an assigned delegation upward to your superior',
    usage:
      'pelago bot report [--delegation <D-xxx>] (--summary <deliverable> | --summary-file <path>) [--deliverables <path1,path2>] [--checks "a; b" | --checks-file <path>] [--artifacts <art_1,art_2>] [--correction <what changed, or why work that was sent back is right as it is>] [--result-json <json>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'delegation',
      'summary',
      'summary-file',
      'checks',
      'checks-file',
      'result-json',
      'artifacts',
      'deliverables',
      'deliverable', 'correction'
    ]
  },
  {
    path: ['bot', 'escalate'],
    summary: 'Escalate a blocker upward to your first active superior (or owner if top-level)',
    usage:
      'pelago bot escalate (--reason <blocker> | --reason-file <path>) [--delegation <D-xxx>] [--severity warn|blocker] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'delegation', 'reason', 'reason-file', 'severity']
  },
  {
    path: ['bot', 'delegation', 'list'],
    summary: 'List Pelago hierarchical delegations',
    usage: 'pelago bot delegation list [--bot <name>] [--batch <id>] [--active] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'batch', 'active'],
    booleanFlags: ['active']
  },
  {
    path: ['bot', 'delegation', 'accept'],
    summary: 'Accept a subordinate deliverable (or all reported deliverables you issued in a batch) and close it',
    usage: 'pelago bot delegation accept (--id <D-xxx> [--report-version <n>] | --batch <id>) [--open-parts stop|keep] [--note <str> | --note-file <path>] [--feedback <str> | --feedback-file <path>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'report-version', 'batch', 'open-parts', 'note', 'note-file', 'feedback', 'feedback-file']
  },
  {
    path: ['bot', 'delegation', 'reject'],
    summary: 'Reject a subordinate deliverable with feedback to request rework',
    usage: 'pelago bot delegation reject --id <D-xxx> [--feedback <what is wrong, where, compared with what> | --feedback-file <path>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'feedback', 'feedback-file']
  },
  {
    path: ['bot', 'delegation', 'cancel'],
    summary: 'Cancel a delegation and stop everything handed on from it',
    usage: 'pelago bot delegation cancel --id <D-xxx> [--feedback <str> | --feedback-file <path>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'feedback', 'feedback-file']
  },
  ...PELAGO_ORG_QUESTION_SPECS
]
