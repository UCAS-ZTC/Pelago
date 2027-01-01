import type { SettingsNavTarget } from '@/components/settings/navigation/settings-navigation-types'
import { botSettingsTargetFromSectionId } from '@/components/settings/bots/bot-settings-section-ids'

type PaletteSettingsTarget = { pane: SettingsNavTarget; repoId: string | null; sectionId?: string }

/** The Settings pane (and repo or bot section) a palette settings result opens; a place inside it goes first. */
export function getSettingsTargetFromSectionId(
  sectionId: string,
  placeInside?: string
): PaletteSettingsTarget {
  const target = paneOf(sectionId)
  return placeInside ? { ...target, sectionId: placeInside } : target
}

function paneOf(sectionId: string): PaletteSettingsTarget {
  if (sectionId.startsWith('repo-')) {
    return { pane: 'repo', repoId: sectionId.slice('repo-'.length) }
  }
  const pane = sectionId as SettingsNavTarget
  return botSettingsTargetFromSectionId(sectionId) ?? { pane, repoId: null }
}
