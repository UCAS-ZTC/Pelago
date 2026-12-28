// Ready-made scheduled tasks for employees, for people who have no code project.
import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { AutomationTemplate } from './automation-templates'

export const getEmployeeTaskTemplates = createLocalizedCatalog((): AutomationTemplate[] => [
  {
    id: 'employee-morning',
    forEmployee: true,
    category: translate(
      'pelago.schedules.templates.morning.category',
      'Every weekday'
    ),
    label: translate(
      'pelago.schedules.templates.morning.label',
      'Morning to-do list'
    ),
    description: translate(
      'pelago.schedules.templates.morning.description',
      'Each morning, looks at what is unfinished and lists what matters today.'
    ),
    name: translate(
      'pelago.schedules.templates.morning.name',
      'Morning to-do list'
    ),
    prompt: translate(
      'pelago.schedules.templates.morning.prompt',
      'Look at our recent chats, your memory and your working folder. List what is still unfinished and what should be done today: at most 8 items, the most important first. Put decisions you need from me in a separate list. If there is nothing new, just say so.'
    ),
    preset: 'weekdays',
    time: '09:00',
    missedRunGraceMinutes: '720'
  },
  {
    id: 'employee-news',
    forEmployee: true,
    category: translate(
      'pelago.schedules.templates.news.category',
      'Every day'
    ),
    label: translate(
      'pelago.schedules.templates.news.label',
      'Daily news on your topic'
    ),
    description: translate(
      'pelago.schedules.templates.news.description',
      'Searches the web for a topic you choose and gives you the links.'
    ),
    name: translate(
      'pelago.schedules.templates.news.name',
      'Daily news on your topic'
    ),
    prompt: translate(
      'pelago.schedules.templates.news.prompt',
      'Search the web for important news from the last 24 hours about [write your topic here]. Pick at most 5 items worth reading. Describe each in one or two sentences and add the link to the source. If nothing important happened, just say so.'
    ),
    preset: 'daily',
    time: '08:30',
    missedRunGraceMinutes: '720'
  },
  {
    id: 'employee-weekly',
    forEmployee: true,
    category: translate(
      'pelago.schedules.templates.weekly.category',
      'Every Friday'
    ),
    label: translate(
      'pelago.schedules.templates.weekly.label',
      'Weekly summary'
    ),
    description: translate(
      'pelago.schedules.templates.weekly.description',
      'Sums up what was done this week and what comes next.'
    ),
    name: translate(
      'pelago.schedules.templates.weekly.name',
      'Weekly summary'
    ),
    prompt: translate(
      'pelago.schedules.templates.weekly.prompt',
      'Sum up this week: what we finished, what is still open, and what should come first next week. Keep it to one page. Save it as a file in your working folder and give me a short version here.'
    ),
    preset: 'weekly',
    time: '16:30',
    dayOfWeek: '5',
    missedRunGraceMinutes: '720'
  },
  {
    id: 'employee-tidy',
    forEmployee: true,
    category: translate(
      'pelago.schedules.templates.tidy.category',
      'Every Monday'
    ),
    label: translate(
      'pelago.schedules.templates.tidy.label',
      'Tidy up files'
    ),
    description: translate(
      'pelago.schedules.templates.tidy.description',
      'Looks through the working folder and suggests how to tidy it. Changes nothing.'
    ),
    name: translate(
      'pelago.schedules.templates.tidy.name',
      'Tidy up files'
    ),
    prompt: translate(
      'pelago.schedules.templates.tidy.prompt',
      'Look through your working folder. List files that are duplicates, out of date or badly named, and suggest how to tidy them. Do not move or delete anything until I agree.'
    ),
    preset: 'weekly',
    time: '10:00',
    dayOfWeek: '1',
    missedRunGraceMinutes: '720'
  }
])
