import { formatShortTimeAgo } from '../../../shared/time-format/short-time-ago'
import { translate } from './i18n'
import type { Translate } from './use-translate'

/** Localized compact age ("now / 5m / 3h / 2d", "刚刚 / 5分钟 / 3小时 / 2天") using shared buckets. */
export function formatUiShortTimeAgo(
  ts: number,
  now?: number,
  t: Translate = translate
): string {
  const raw = formatShortTimeAgo(ts, now)
  if (raw === 'now') {
    return t('pelago.time.shortAgo.now', 'now')
  }
  const unit = raw.at(-1)
  const n = raw.slice(0, -1)
  if (unit === 'm') {
    return t('pelago.time.shortAgo.minutes', '{{n}}m', { n })
  }
  if (unit === 'h') {
    return t('pelago.time.shortAgo.hours', '{{n}}h', { n })
  }
  if (unit === 'd') {
    return t('pelago.time.shortAgo.days', '{{n}}d', { n })
  }
  return raw
}
