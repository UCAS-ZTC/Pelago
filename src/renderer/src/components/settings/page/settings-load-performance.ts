import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { resolveCloudSafeSettingsTarget } from '../navigation/pelago-cloud-compat-settings-quarantine'
import { getSettingsSectionId } from '../navigation/settings-navigation-foundations'
import type { SettingsNavigationTarget } from '../navigation/settings-navigation-types'

const EAGER_SECTION_IDS = new Set(['general'])

/** Resolves the initial active section from a pending deep link so opening Settings never flashes General first. */
export function resolveInitialSettingsSectionId(
  settings: Pick<GlobalSettings, 'pelagoCloudCompatEnabled'> | null,
  target: SettingsNavigationTarget | null,
  repoIdToRepresentative: Map<string, string>
): string {
  if (!settings || !target || target.intent === 'toggle') {
    return 'general'
  }
  const rawSectionId = getSettingsSectionId(
    target.pane,
    target.repoId,
    repoIdToRepresentative,
    target.sectionId
  )
  return resolveCloudSafeSettingsTarget(
    target,
    rawSectionId,
    settings.pelagoCloudCompatEnabled === true
  ).paneSectionId
}

export function deriveNeededSectionIds(args: {
  navSectionIds: string[]
  mountedSectionIds: Set<string>
  activeSectionId: string | null
  pendingSectionId: string | null
  protectedSectionIds?: Iterable<string>
  query: string
  visibleSectionIds: Set<string>
}): Set<string> {
  const hasSearchQuery = args.query.trim() !== ''
  const next = hasSearchQuery ? new Set<string>() : new Set(args.mountedSectionIds)
  if (!hasSearchQuery) {
    for (const sectionId of args.navSectionIds) {
      if (EAGER_SECTION_IDS.has(sectionId)) {
        next.add(sectionId)
      }
    }
  }
  if (
    args.activeSectionId &&
    (!hasSearchQuery || args.visibleSectionIds.has(args.activeSectionId))
  ) {
    next.add(args.activeSectionId)
  }
  if (args.pendingSectionId) {
    next.add(args.pendingSectionId)
  }
  if (args.protectedSectionIds) {
    for (const sectionId of args.protectedSectionIds) {
      next.add(sectionId)
    }
  }
  return next
}

export function getInitialMountedSectionIds(initialSectionId?: string): Set<string> {
  const next = new Set(EAGER_SECTION_IDS)
  if (initialSectionId) {
    next.add(initialSectionId)
  }
  return next
}
