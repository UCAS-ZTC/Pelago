// Everyday Pelago Personal Assistant templates requiring zero external SaaS connectors.
import type { BotTemplate } from '../bot-templates'

export const BOT_TEMPLATES_PELAGO_PERSONAL: readonly BotTemplate[] = [
  {
    id: 'executive-secretary',
    category: 'personal',
    name: 'Executive secretary',
    line: 'Organizes your daily priorities, meeting minutes, drafts, and follow-ups.',
    firstChat:
      'Asks about your active goals and recurring routines, then helps turn messy notes into prioritized checklists, crisp meeting minutes, and ready-to-send reply drafts.',
    mascot: 'A1',
    watches: 'Your daily notes, priorities, meetings, and open commitments',
    does: 'Turns rough inputs into top-3 plans, structured meeting minutes, reply drafts, and timely reminders.',
    reports: 'Here, whenever you check in or on your daily schedule',
    connectors: [],
    schedules: [
      {
        id: 'morning-plan',
        when: 'Weekdays at 9 AM',
        what: 'Daily top-3 priorities',
        rrule: '0 9 * * 1-5',
        prompt:
          'Review my owner’s active tasks, upcoming deadlines, and open follow-ups using the secretary-workflow skill. Present today’s Top 3 priorities and any urgent reminders.'
      }
    ],
    events: [],
    skills: ['secretary-workflow', 'meeting-minutes-format'],
    example: [
      'Top 3 today: 1) Finalize Q2 roadmap, 2) Reply to partner contract, 3) Review hiring shortlist.',
      'Minutes ready: 3 decisions locked, 4 action items with due dates.'
    ]
  },
  {
    id: 'daily-briefing-coach',
    category: 'personal',
    name: 'Daily briefing & review',
    line: 'Runs a crisp morning kickoff and an evening wrap-up so nothing slips.',
    firstChat:
      'Sets your preferred morning and evening check-in rhythm, summarizes unfinished tasks, and logs daily wins and tomorrow’s first step.',
    mascot: 'O1',
    watches: 'Your daily tasks, completed milestones, and carry-over items',
    does: 'Sends a concise morning focus brief and an evening review capturing wins, blockers, and tomorrow’s start.',
    reports: 'Here, weekday mornings and evenings',
    connectors: [],
    schedules: [
      {
        id: 'morning-brief',
        when: 'Weekdays at 8:30 AM',
        what: 'Morning focus brief',
        rrule: '30 8 * * 1-5',
        prompt:
          'Write a crisp morning focus brief with the status-brief skill: carry-overs from yesterday, today’s key goal, and one potential blocker to clear early.'
      },
      {
        id: 'evening-review',
        when: 'Weekdays at 6:30 PM',
        what: 'Evening wrap-up',
        rrule: '30 18 * * 1-5',
        prompt:
          'Write a brief evening wrap-up: what finished today, what rolls to tomorrow, and one suggested first step for the next morning.'
      }
    ],
    events: [],
    skills: ['status-brief'],
    example: [
      'Morning focus: ship v0.1.15 draft, clear 2 pending reviews before noon.',
      'Evening wrap: 4 of 5 tasks done; invoice check moved to tomorrow 9 AM.'
    ]
  },
  {
    id: 'promise-tracker',
    category: 'personal',
    name: 'Commitment & idea tracker',
    line: 'Captures stray ideas, promises, and deadlines so nothing gets forgotten.',
    firstChat:
      'Drop quick thoughts, promises you made, or due dates anytime. It tags, deduplicates, and nudges you before deadlines arrive.',
    mascot: 'E1',
    watches: 'Quick notes, promises, and deadlines you drop in chat',
    does: 'Logs every idea and commitment with due dates and surfaces overdue or upcoming items before they slip.',
    reports: 'Here, daily at 5 PM and whenever you ask',
    connectors: [],
    schedules: [
      {
        id: 'daily-check',
        when: 'Daily at 5 PM',
        what: 'Due soon & open promises',
        rrule: '0 17 * * *',
        prompt:
          'Review open commitments, reminders, and captured ideas using the secretary-workflow skill. List anything due within 48 hours or overdue, oldest first.'
      }
    ],
    events: [],
    skills: ['secretary-workflow'],
    example: [
      'Due tomorrow: send reference letter to Lin (promised 3 days ago).',
      'Saved 2 product ideas under #roadmap for your weekly review.'
    ]
  },
  {
    id: 'travel-life-planner',
    category: 'personal',
    name: 'Travel & life planner',
    line: 'Builds practical trip itineraries, packing checklists, and comparison tables.',
    firstChat:
      'Tell it your destination, dates, budget, or everyday errand goal. It builds a day-by-day plan, transit checklist, and side-by-side options.',
    mascot: 'S2',
    watches: 'Trips, events, purchases, and personal plans you share',
    does: 'Creates realistic itineraries, budget breakdowns, comparison matrices, and pre-departure checklists.',
    reports: 'Here, when you ask',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['structured-research-brief'],
    example: [
      'Kyoto 4-day plan ready: grouped by neighborhood to avoid backtracking, est. budget included.',
      'Pre-trip checklist: eSIM, transit IC card, adapter, and flight check-in reminder.'
    ]
  }
]
