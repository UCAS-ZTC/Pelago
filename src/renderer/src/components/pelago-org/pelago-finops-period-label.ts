// The one name of a cost period, so that every place says which days its sum is about.
import type { Translate } from '@/i18n/use-translate'
import type { FinopsPeriod } from '../../../../shared/ztc-bots/pelago-finops-period'

export function finopsPeriodLabel(period: FinopsPeriod, t: Translate): string {
  switch (period) {
    case 'week':
      return t('pelago.finops.period.week', 'This week')
    case 7:
      return t('pelago.finops.period.days7', 'Last 7 days')
    case 30:
      return t('pelago.finops.period.days30', 'Last 30 days')
  }
}
