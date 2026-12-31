// Status bar subsection inside Settings -> Appearance, respecting Plan A and Company Mode hints.
import type React from 'react'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { hasAnyEnabledExternalAgents } from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { StatusBarItem } from '../../../../../shared/ui-chrome/ui-chrome-types'
import { PelagoStatusBarModeSetting } from '@/pelago-shell/PelagoAppearanceShellControls'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '../../../store/index'
import { useAvailableStatusBarToggles } from '../../status-bar/composition/use-available-status-bar-toggles'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { matchesSettingsSearch, normalizeSettingsSearchQuery } from '../search/settings-search'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroupNestedRows } from '../section-layout/SettingsGroup'
import { getStatusBarToggles } from './appearance-status-bar-search'
import { getStatusBarUsageFormatEntry } from './appearance-status-bar-usage-format-search'
import {
  getUsagePercentageDisplayEntry,
  USAGE_PERCENTAGE_DISPLAY_SETTING_ID
} from './appearance-usage-percentage-search'
import { AppearanceStatusBarToggles } from './AppearanceStatusBarToggles'
import { getPelagoQuotaBarSearchEntries } from './pelago-appearance-search'
import { StatusBarUsageFormatSetting } from './StatusBarUsageFormatSetting'

const ENGINEERING_ONLY_STATUS_BAR_ITEMS = new Set<StatusBarItem>([
  'resource-usage',
  'ports',
  'git-blame'
])
const ENGINEERING_OR_COMPACT_STATUS_BAR_ITEMS = new Set<StatusBarItem>(['ssh'])

export function AppearanceStatusBarSection({
  settings,
  forceVisiblePrimary
}: {
  settings: GlobalSettings
  forceVisiblePrimary: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceTier = usePelagoWorkspaceTier()
  const isCompanyMode = workspaceTier === 'simple'
  const hasExternalAgents = hasAnyEnabledExternalAgents(settings.pelagoEnabledExternalAgents)
  const searchQuery = useAppStore((state) => state.settingsSearchQuery)
  const isSearching = normalizeSettingsSearchQuery(searchQuery).length > 0
  const statusBarItems = useAppStore((state) => state.statusBarItems)
  const toggleStatusBarItem = useAppStore((state) => state.toggleStatusBarItem)
  const usagePercentageDisplay = useAppStore((state) => state.usagePercentageDisplay)
  const setUsagePercentageDisplay = useAppStore((state) => state.setUsagePercentageDisplay)
  const recordFeatureInteraction = useAppStore((state) => state.recordFeatureInteraction)
  const statusBarUsageFormat = useAppStore((state) => state.statusBarUsageFormat)
  const setStatusBarUsageFormat = useAppStore((state) => state.setStatusBarUsageFormat)
  const rawVisibleStatusBarToggles = useAvailableStatusBarToggles(getStatusBarToggles())
  const engineeringOnlyHint = t(
    'pelago.settings.statusBarEngineeringOnlyHint',
    'Only takes effect in Engineering Mode.'
  )
  const engineeringOrCompactHint = t(
    'pelago.settings.statusBarEngineeringHint',
    'Shown in Engineering Mode or Compact Bar.'
  )
  const visibleStatusBarToggles = isCompanyMode
    ? rawVisibleStatusBarToggles.map((toggle) => {
        const hint = ENGINEERING_ONLY_STATUS_BAR_ITEMS.has(toggle.id)
          ? engineeringOnlyHint
          : ENGINEERING_OR_COMPACT_STATUS_BAR_ITEMS.has(toggle.id)
            ? engineeringOrCompactHint
            : null
        return hint
          ? { ...toggle, toggleDescription: `${toggle.toggleDescription} (${hint})` }
          : toggle
      })
    : rawVisibleStatusBarToggles
  const usagePercentageDisplayEntry = getUsagePercentageDisplayEntry()
  const statusBarUsageFormatEntry = getStatusBarUsageFormatEntry()
  const statusBarTitle = t('auto.components.settings.AppearancePane.3a5d06686d', 'Status bar')
  const statusBarDescription = t(
    'auto.components.settings.AppearancePane.statusBarDescription',
    'Choose which indicators appear in the status bar.'
  )
  const statusBarKeywords = [
    'status bar',
    'indicators',
    'quota',
    'remaining',
    'projects only',
    'always show',
    'hidden'
  ]
  const statusBarSectionMatches = matchesSettingsSearch(searchQuery, {
    title: statusBarTitle,
    description: statusBarDescription,
    keywords: statusBarKeywords
  })
  const statusBarControlMatches =
    matchesSettingsSearch(searchQuery, getPelagoQuotaBarSearchEntries()) ||
    (hasExternalAgents && matchesSettingsSearch(searchQuery, usagePercentageDisplayEntry)) ||
    (hasExternalAgents && matchesSettingsSearch(searchQuery, statusBarUsageFormatEntry)) ||
    visibleStatusBarToggles.some((toggle) =>
      matchesSettingsSearch(searchQuery, {
        title: toggle.title,
        description: toggle.description,
        keywords: toggle.keywords
      })
    )
  const showStatusBarControls = !isSearching || statusBarSectionMatches || statusBarControlMatches

  return (
    <SearchableSetting
      title={statusBarTitle}
      keywords={statusBarKeywords}
      forceVisible={forceVisiblePrimary || statusBarSectionMatches || statusBarControlMatches}
    >
      <SettingsRow label={statusBarTitle} description={statusBarDescription} control={null} />
      {showStatusBarControls ? (
        <SettingsGroupNestedRows>
          <PelagoStatusBarModeSetting />
          {hasExternalAgents ? (
            <>
              <SearchableSetting
                id={USAGE_PERCENTAGE_DISPLAY_SETTING_ID}
                title={usagePercentageDisplayEntry.title}
                description={usagePercentageDisplayEntry.description}
                keywords={usagePercentageDisplayEntry.keywords}
              >
                <SettingsRow
                  label={usagePercentageDisplayEntry.title}
                  description={usagePercentageDisplayEntry.description}
                  control={
                    <SettingsSegmentedControl
                      ariaLabel={usagePercentageDisplayEntry.title}
                      value={usagePercentageDisplay}
                      onChange={setUsagePercentageDisplay}
                      options={[
                        {
                          value: 'used',
                          label: t(
                            'auto.components.settings.AppearanceWindowSidebarSection.usagePercentageDisplayUsed',
                            'Used'
                          )
                        },
                        {
                          value: 'remaining',
                          label: t(
                            'auto.components.settings.AppearanceWindowSidebarSection.usagePercentageDisplayRemaining',
                            'Remaining'
                          )
                        }
                      ]}
                    />
                  }
                />
              </SearchableSetting>

              <SearchableSetting
                title={statusBarUsageFormatEntry.title}
                description={statusBarUsageFormatEntry.description}
                keywords={statusBarUsageFormatEntry.keywords}
                className="space-y-2"
              >
                <StatusBarUsageFormatSetting
                  format={statusBarUsageFormat}
                  onChange={setStatusBarUsageFormat}
                />
              </SearchableSetting>
            </>
          ) : null}

          <AppearanceStatusBarToggles
            toggles={visibleStatusBarToggles}
            statusBarItems={statusBarItems}
            toggleStatusBarItem={toggleStatusBarItem}
            recordFeatureInteraction={recordFeatureInteraction}
          />
        </SettingsGroupNestedRows>
      ) : null}
    </SearchableSetting>
  )
}
