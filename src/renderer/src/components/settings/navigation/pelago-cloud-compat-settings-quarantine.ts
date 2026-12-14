import type { SettingsNavSection, SettingsNavigationTarget } from './settings-navigation-types'

/**
 * Settings panes that depend on upstream Orca cloud auth, link sharing, or plugin marketplace.
 * Excluded from Ctrl+K and Settings search while `pelagoCloudCompatEnabled !== true`.
 * Note: the top-level `artifacts` page routes to Pelago's local Verified Artifacts; only the
 * `artifacts` Settings pane (`ArtifactsSettingsPane`) is cloud link sharing.
 */
export const PELAGO_CLOUD_ONLY_SETTINGS_SECTION_IDS: ReadonlySet<string> = new Set([
  'orca-account',
  'share-skills',
  'shared-links',
  'artifacts',
  'plugins'
])

/** Quick-palette actions pointing to cloud-quarantined surfaces when Cloud Compat is off. */
export const PELAGO_CLOUD_ONLY_CMD_J_ACTION_IDS: ReadonlySet<string> = new Set([
  'pelago-open-plugins'
])

export function isCloudQuarantinedSettingsSection(sectionId: string): boolean {
  return PELAGO_CLOUD_ONLY_SETTINGS_SECTION_IDS.has(sectionId)
}

export function filterCloudCompatSettingsSections<T extends Pick<SettingsNavSection, 'id'>>(
  sections: readonly T[],
  cloudCompatEnabled: boolean
): T[] {
  return cloudCompatEnabled
    ? [...sections]
    : sections.filter((section) => !PELAGO_CLOUD_ONLY_SETTINGS_SECTION_IDS.has(section.id))
}

export function filterCloudCompatCmdJActions<T extends { id: string }>(
  actions: readonly T[],
  cloudCompatEnabled: boolean
): T[] {
  return cloudCompatEnabled
    ? [...actions]
    : actions.filter((action) => !PELAGO_CLOUD_ONLY_CMD_J_ACTION_IDS.has(action.id))
}

export function resolveCloudSafeSettingsTarget(
  target: SettingsNavigationTarget,
  paneSectionId: string,
  cloudCompatEnabled: boolean
): { target: SettingsNavigationTarget; paneSectionId: string; redirected: boolean } {
  if (!cloudCompatEnabled && isCloudQuarantinedSettingsSection(paneSectionId)) {
    return {
      target: { pane: 'general', repoId: null },
      paneSectionId: 'general',
      redirected: true
    }
  }
  return { target, paneSectionId, redirected: false }
}
