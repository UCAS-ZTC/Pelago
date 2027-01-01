// "24 hr on average": minutes only while they can still be pictured.
import type { Translate } from '@/i18n/use-translate'

const HOUR = 60
const DAY = 24 * HOUR

const rounded = (value: number): number => Number(value.toFixed(value < 10 ? 1 : 0))

export function averageTimeWords(minutes: number, t: Translate): string {
  if (minutes < HOUR) {
    return t('ztc.org.efficiency.avgCycleShort', '{{min}} min on average', { min: minutes })
  }
  if (minutes < 2 * DAY) {
    return t('pelago.org.efficiency.avgHours', '{{hours}} hr on average', {
      hours: rounded(minutes / HOUR)
    })
  }
  return t('pelago.org.efficiency.avgDays', '{{days}} d on average', { days: rounded(minutes / DAY) })
}
