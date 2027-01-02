// A change of whom company skills are for, in the owner's language, as a request and the record show it.
import type { Translate } from '@/i18n/use-translate'
import { readSkillAudienceSummary } from '../../../../shared/ztc-bots/pelago-skill-audience'

/** Null when the summary is about something else. */
export function skillAudienceChangeWords(summary: string, t: Translate): string | null {
  return (
    readSkillAudienceSummary(summary)
      .map(({ skill, who }) =>
        t('pelago.skills.audience.change', 'skill {{skill}} for {{who}}', {
          skill,
          who: who ?? t('pelago.skills.audience.wholeCompany', 'Whole company')
        })
      )
      .join('; ') || null
  )
}
