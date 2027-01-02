// CLI command specs for what all employees share: shared-soul, shared-defaults and shared-skills.
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import {
  PELAGO_SHARED_SKILL_MAX_FILE_BYTES,
  PELAGO_SHARED_SKILL_MAX_FILES,
  PELAGO_SHARED_SKILL_MAX_TOTAL_BYTES
} from '../../shared/ztc-bots/pelago-shared-skill-limits'
import { ZTC_SHARED_DEFAULTS_OWNER_FIELDS } from '../../shared/ztc-bots/ztc-shared-defaults-rights'
import type { CommandSpec } from '../discovery/command-spec'

const DRY_RUN_NOTE = '--dry-run shows what would change, before and after, and changes nothing.'

export const PELAGO_SHARED_SETTINGS_COMMAND_SPECS: CommandSpec[] = [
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
      'pelago bot shared-soul set (--text <md> | --text-file <path> | --append <md>) [--dry-run] [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'text', 'text-file', 'append', 'dry-run', 'reason'],
    booleanFlags: ['dry-run'],
    notes: [DRY_RUN_NOTE]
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
      'pelago bot shared-defaults set [--agent <agent|none>] [--permission-mode <mode|none>] [--inherit-soul true|false] [--inherit-memory true|false] [--inherit-skills true|false] [--team-roster true|false] [--host-mcp true|false] [--google true|false] [--web-access true|false] [--link-all-projects true|false] [--delegation-timeout <1..1440>] [--chief-group-triage true|false] [--digest-mode ai|zero_token] [--daily-digest true|false] [--daily-digest-time <HH:MM>] [--weekly-digest true|false] [--weekly-digest-day <0..6>] [--weekly-digest-time <HH:MM>] [--web-allow <domains|none>] [--web-block <domains|none>] [--combat-memory true|false] [--combat-memory-daytime true|false] [--terms pragmatic|corporate|alibaba|advisory] [--skill-projects <names|none>] [--dry-run] [--reason <why>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS, 'agent', 'permission-mode', 'inherit-soul', 'inherit-memory',
      'inherit-skills', 'team-roster', 'host-mcp', 'google', 'web-access', 'link-all-projects',
      'delegation-timeout', 'chief-group-triage', 'digest-mode', 'daily-digest',
      'daily-digest-time', 'weekly-digest', 'weekly-digest-day', 'weekly-digest-time',
      'web-allow', 'web-block', 'combat-memory', 'combat-memory-daytime', 'terms',
      'skill-projects', 'dry-run', 'reason'
    ],
    booleanFlags: ['dry-run'],
    notes: [
      '--web-allow, --web-block and --skill-projects take the whole new list, separated by commas; none empties it. With an empty --web-allow list every domain is allowed that is not blocked.',
      '--combat-memory turns the nightly notes from finished work on or off, --combat-memory-daytime the catch-up by day after a missed night.',
      '--terms picks the names used for owner, managers and departments. Names typed in by hand are replaced; the company name stays.',
      `Only the owner changes these, in the Pelago window: ${ZTC_SHARED_DEFAULTS_OWNER_FIELDS.join(', ')}.`,
      DRY_RUN_NOTE
    ]
  },
  {
    path: ['bot', 'shared-skills', 'list'],
    summary: 'List the skills all employees inherit',
    usage: 'pelago bot shared-skills list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['bot', 'shared-skills', 'show'],
    summary: 'Show one shared skill: its files and the text of SKILL.md or another file',
    usage: 'pelago bot shared-skills show <name> [--part <file in the skill>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'part'],
    positionalArgs: ['name']
  },
  {
    path: ['bot', 'shared-skills', 'add'],
    summary: 'Add a skill all employees inherit, from a folder or one text file',
    usage:
      'pelago bot shared-skills add --source <folder|text file> [--name <short-name>] [--replace] [--dry-run] [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'source', 'name', 'replace', 'dry-run', 'reason'],
    booleanFlags: ['replace', 'dry-run'],
    notes: [
      'The folder holds SKILL.md; one text file becomes SKILL.md. It begins with lines for name and description between two lines of ---.',
      `Text files only, at most ${PELAGO_SHARED_SKILL_MAX_FILES} files, ${PELAGO_SHARED_SKILL_MAX_FILE_BYTES} bytes each and ${PELAGO_SHARED_SKILL_MAX_TOTAL_BYTES} bytes together; no links, no passwords or keys. The source must be in a place you may read.`,
      'For a skill of one employee only, use: pelago bot skill-write.',
      DRY_RUN_NOTE
    ]
  },
  {
    path: ['bot', 'shared-skills', 'remove'],
    summary: 'Remove a skill from all employees; the owner can undo it in the audit record',
    usage: 'pelago bot shared-skills remove <name> [--dry-run] [--reason <why>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'dry-run', 'reason'],
    positionalArgs: ['name'],
    booleanFlags: ['dry-run'],
    notes: [DRY_RUN_NOTE]
  }
]
