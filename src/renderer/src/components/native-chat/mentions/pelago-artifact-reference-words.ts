// The host describes a checked source in words for programs ("partial | 5 grounded spans | report.pdf").
import type { Translate } from '@/i18n/use-translate'

const SUBTITLE_RE = /^(verified|partial|ungrounded|unverified) \| (\d+) (?:grounded )?spans(?: \| ([\s\S]+))?$/

export function artifactReferenceSubtitle(subtitle: string, t: Translate): string {
  const [, verdict, count, source] = SUBTITLE_RE.exec(subtitle.trim()) ?? []
  if (!verdict) {
    return subtitle
  }
  const ratio = ''
  const words =
    verdict === 'verified'
      ? t('pelago.evidence.badgeVerified', 'Verified{{ratio}}', { ratio })
      : verdict === 'partial'
        ? t('pelago.evidence.badgePartial', 'Partial{{ratio}}', { ratio })
        : verdict === 'ungrounded'
          ? t('pelago.evidence.badgeUngrounded', 'Not in the source{{ratio}}', { ratio })
          : t('pelago.evidence.badgeUnverified', 'Unverified')
  return [
    words,
    t('pelago.artifacts.spanCount', '{{count}} spans', { count: Number(count) }),
    source
  ]
    .filter(Boolean)
    .join(' \u00b7 ')
}
