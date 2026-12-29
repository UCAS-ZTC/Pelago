// The ready-made sentences under Home's box, and the short words that stand for them in a task title.
import type { Translate } from '@/i18n/use-translate'
import type { AskChiefDraftMode } from './pelago-dashboard-session-storage'

export type AskChiefStarter = {
  id: string
  mode: AskChiefDraftMode
  /** The button, and the title of a task that says nothing more than the sentence. */
  label: string
  /** Put into the box; one that ends in a colon still needs the reader's own words. */
  prompt: string
  /** Stands before the reader's own words in the title. */
  titleLead: string
}

export function askChiefStarters(t: Translate): AskChiefStarter[] {
  return [
    {
      id: 'write-document',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipWriteDocShort', 'Write a document'),
      prompt: t('pelago.home.askChief.chipWriteDoc', 'Please write a document for me about: '),
      titleLead: t('pelago.home.askChief.titleWriteDoc', 'Document: ')
    },
    {
      id: 'collect-information',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipCollectInfoShort', 'Collect information'),
      prompt: t(
        'pelago.home.askChief.chipCollectInfo',
        'Please collect information, sum it up in short points and name the sources. I want to know: '
      ),
      titleLead: t('pelago.home.askChief.titleCollectInfo', 'Find out: ')
    },
    {
      id: 'plan-week',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipPlanWeekShort', 'Plan my week'),
      prompt: t(
        'pelago.home.askChief.chipPlanWeek',
        'Please plan my week and list what to do first each day. I need to finish: '
      ),
      titleLead: t('pelago.home.askChief.titlePlanWeek', 'Week plan: ')
    },
    {
      id: 'code-task',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipCodeTaskShort', 'Change code and test it'),
      prompt: t(
        'pelago.home.askChief.chipCodeTask',
        'Assign engineering to implement the requested fix on an isolated branch, run tests, and report the diff for review.'
      ),
      titleLead: t('pelago.home.askChief.titleCodeTask', 'Code change: ')
    },
    {
      id: 'summary',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipSummaryShort', 'What was done today'),
      prompt: t(
        'ztc.home.askChief.chipSummary',
        'Sum up what each employee did today and list anything that is stuck.'
      ),
      titleLead: t('pelago.home.askChief.titleSummary', 'Done today: ')
    },
    {
      id: 'quick-chat',
      mode: 'chat',
      label: t('pelago.home.askChief.chipQuickChatShort', 'Who is doing what'),
      prompt: t(
        'pelago.home.askChief.chipQuickChat',
        'Briefly tell me what each employee is currently responsible for and whether anyone is idle.'
      ),
      titleLead: t('pelago.home.askChief.titleQuickChat', 'Who does what: ')
    }
  ]
}

const STARTER_LANGUAGES = ['en', 'zh', 'zh-Hant'] as const

/** Also the sentences of the other languages: a draft outlives a change of the app's language. */
export function askChiefStartersInEveryLanguage(t: Translate): AskChiefStarter[] {
  return STARTER_LANGUAGES.flatMap((lng) =>
    askChiefStarters((key, fallback, options) => t(key, fallback, { ...options, lng }))
  )
}
