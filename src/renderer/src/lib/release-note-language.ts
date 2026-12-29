// Which of a release note's languages this reader gets.
import type { ChangelogRelease } from '../../../shared/updater/update-status-types'

export type ReleaseNoteLanguage = 'zh-Hans' | 'zh-Hant' | 'en'

export function releaseNoteLanguage(resolvedLanguage: string | undefined): ReleaseNoteLanguage {
  const lower = (resolvedLanguage ?? '').toLowerCase()
  if (lower.startsWith('zh')) {
    return lower.includes('hant') || lower.includes('tw') || lower.includes('hk')
      ? 'zh-Hant'
      : 'zh-Hans'
  }
  return 'en'
}

export function localizedRelease(
  release: ChangelogRelease,
  resolvedLanguage: string | undefined
): { title: string; description: string } {
  const language = releaseNoteLanguage(resolvedLanguage)
  return (language === 'en' ? undefined : release.chinese?.[language]) ?? release
}

/** What a release title says besides "Pelago v1.2.3", which the update card already shows. */
export function releaseHeadline(title: string, version: string): string | null {
  let rest = title.trim()
  for (const known of ['Pelago', 'v', version]) {
    if (rest.toLowerCase().startsWith(known.toLowerCase())) {
      rest = rest.slice(known.length).trimStart()
    }
  }
  return rest.replace(/^[\s:\uFF1A|\u2013\u2014-]+/, '') || null
}
