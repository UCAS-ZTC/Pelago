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
