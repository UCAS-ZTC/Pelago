// Pelago Local System Maintenance & Automation templates (read-only audit first, explicit confirmation before edits).
import type { BotTemplate } from '../bot-templates'

export const BOT_TEMPLATES_LOCAL_SYSOPS: readonly BotTemplate[] = [
  {
    id: 'local-system-maintainer',
    category: 'ops',
    name: 'Local system maintainer',
    line: 'Audits disk hogs, dev caches, high-load processes, and network issues safely.',
    firstChat:
      'Runs read-only checks on disk usage, npm/pnpm/pip/Docker caches, memory hogs, or network/proxy health, then presents a clear cleanup plan for your approval before touching anything.',
    mascot: 'J1',
    watches: 'Your local disk space, dev caches, running processes, and network health',
    does: 'Diagnoses bottlenecks read-only first, ranks safe space/performance wins, and executes cleanup only after explicit approval.',
    reports: 'Here, Sundays at 10 AM and whenever you ask',
    connectors: [],
    schedules: [
      {
        id: 'weekly-health',
        when: 'Sundays at 10 AM',
        what: 'Read-only disk & cache audit',
        rrule: '0 10 * * 0',
        prompt:
          'Run a read-only local disk and developer cache audit using the local-system-hygiene skill. Report top reclaimable caches with exact commands; do not delete anything until my owner approves.'
      }
    ],
    events: [],
    skills: ['local-system-hygiene'],
    example: [
      'Read-only scan: 14.2 GB reclaimable (pnpm store 6.8 GB, Docker build cache 5.4 GB, temp 2.0 GB).',
      'Exact cleanup commands listed below — reply with the numbers to approve.'
    ]
  },
  {
    id: 'automation-dotfiles-steward',
    category: 'ops',
    name: 'Automation & script steward',
    line: 'Builds safe batch scripts, file organizers, and routine local backups.',
    firstChat:
      'Tell it a repetitive local chore (batch renaming, folder tidying, CSV/JSON transforms, or backup scripts). It writes a clean dry-run preview first before executing.',
    mascot: 'H2',
    watches: 'Repetitive file chores, local scripts, and backup routines you hand it',
    does: 'Writes clean PowerShell/Python automation scripts with dry-run previews and clear rollback instructions.',
    reports: 'Here, when you ask',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['local-system-hygiene'],
    example: [
      'Dry-run preview: 42 screenshots grouped into YYYY-MM folders with zero name collisions.',
      'Ready to apply once you confirm.'
    ]
  }
]
