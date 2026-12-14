import type React from 'react'

import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroupDisclosure } from '../section-layout/SettingsGroupDisclosure'
import { SettingsGroupSubsection } from '../section-layout/SettingsGroup'
import { useAppStore } from '../../../store/index'
import {
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitchRow
} from '../form-controls/SettingsFormControls'
import { getLayoutEntries, getFollowSymlinkedDirectoriesEntry } from './appearance-search'
import {
  getSidebarEntries,
  getLeftSidebarAppearanceEntry,
  getShowPinnedWorktreesInGroupsEntry
} from './appearance-sidebar-search'
import { LeftSidebarAppearanceSetting } from './LeftSidebarAppearanceSetting'
import { AppearanceStatusBarSection } from './AppearanceStatusBarSection'
import { WorktreeCardStyleSetting } from './WorktreeCardStyleSetting'
import { PelagoShellLayoutSetting } from '@/pelago-shell/PelagoAppearanceShellControls'

import { useTranslate } from '@/i18n/use-translate'
import { selectAppRailVisible } from '@/components/app-rail/app-rail-layout'
import {
  matchesSettingsSearch,
  normalizeSettingsSearchQuery,
  type SettingsSearchEntry
} from '../search/settings-search'

type AppearanceWindowSidebarSectionProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  tilingWindowModeEntry?: SettingsSearchEntry
  worktreeCardStyleEntry?: SettingsSearchEntry
  /** Absent when the drawn cards ignore the layout. */
  workspaceCardLayoutEntry?: SettingsSearchEntry
  forceVisiblePrimary?: boolean
}

/** Window & Sidebar appearance section: sidebar/chrome appearance, status bar controls, and layout advanced settings. */
export function AppearanceWindowSidebarSection({
  settings,
  updateSettings,
  tilingWindowModeEntry,
  worktreeCardStyleEntry,
  workspaceCardLayoutEntry,
  forceVisiblePrimary = false
}: AppearanceWindowSidebarSectionProps): React.JSX.Element {
  const t = useTranslate()
  const appRailVisible = useAppStore(selectAppRailVisible)
  const searchQuery = useAppStore((state) => state.settingsSearchQuery)
  const isSearching = normalizeSettingsSearchQuery(searchQuery).length > 0
  const setWorktreeCardMode = useAppStore((state) => state.setWorktreeCardMode)
  const leftSidebarAppearanceEntry = getLeftSidebarAppearanceEntry()
  const sidebarEntries = getSidebarEntries()
  const layoutEntries = getLayoutEntries()
  const followSymlinkEntry = getFollowSymlinkedDirectoriesEntry(t)
  const sidebarAdvancedMatches = matchesSettingsSearch(searchQuery, [
    ...(workspaceCardLayoutEntry ? [workspaceCardLayoutEntry] : []),
    ...sidebarEntries
  ])
  const fileExplorerAdvancedMatches = matchesSettingsSearch(searchQuery, layoutEntries)
  const showSidebarAdvanced = !isSearching || sidebarAdvancedMatches
  const showFileExplorerAdvanced = !isSearching || fileExplorerAdvancedMatches
  const showAdvanced = showSidebarAdvanced || showFileExplorerAdvanced

  return (
    <>
      {tilingWindowModeEntry && (
        <SearchableSetting {...tilingWindowModeEntry} forceVisible={forceVisiblePrimary}>
          <SettingsSwitchRow
            label={tilingWindowModeEntry.title}
            description={tilingWindowModeEntry.description}
            checked={settings.linuxTilingWindowMode === true}
            onChange={() =>
              updateSettings({ linuxTilingWindowMode: settings.linuxTilingWindowMode !== true })
            }
          />
        </SearchableSetting>
      )}
      <PelagoShellLayoutSetting forceVisible={forceVisiblePrimary} />

      <SearchableSetting
        title={leftSidebarAppearanceEntry.title}
        description={leftSidebarAppearanceEntry.description}
        keywords={leftSidebarAppearanceEntry.keywords}
        className="space-y-2"
        forceVisible={forceVisiblePrimary}
      >
        <LeftSidebarAppearanceSetting settings={settings} updateSettings={updateSettings} />
      </SearchableSetting>

      {worktreeCardStyleEntry ? (
        <WorktreeCardStyleSetting
          entry={worktreeCardStyleEntry}
          settings={settings}
          updateSettings={updateSettings}
          forceVisible={forceVisiblePrimary}
        />
      ) : null}

      <AppearanceStatusBarSection settings={settings} forceVisiblePrimary={forceVisiblePrimary} />

      {showAdvanced ? (
        <SettingsGroupDisclosure>
          {showSidebarAdvanced ? (
            <SettingsGroupSubsection
              title={t('auto.components.settings.AppearancePane.dc29f3cc0d', 'Sidebar')}
            >
              {workspaceCardLayoutEntry ? (
                <SearchableSetting
                  title={workspaceCardLayoutEntry.title}
                  description={workspaceCardLayoutEntry.description}
                  keywords={workspaceCardLayoutEntry.keywords}
                >
                  <SettingsRow
                    label={workspaceCardLayoutEntry.title}
                    description={workspaceCardLayoutEntry.description}
                    control={
                      <SettingsSegmentedControl
                        value={settings.compactWorktreeCards ? 'compact' : 'detailed'}
                        onChange={(value) =>
                          setWorktreeCardMode(value === 'compact' ? 'Compact' : 'Default')
                        }
                        ariaLabel={workspaceCardLayoutEntry.title}
                        options={[
                          {
                            value: 'detailed',
                            label: t(
                              'auto.components.sidebar.SidebarWorkspaceOptionsMenu.cc17bd443b',
                              'Detailed'
                            )
                          },
                          {
                            value: 'compact',
                            label: t(
                              'auto.components.sidebar.SidebarWorkspaceOptionsMenu.25105b28cb',
                              'Compact'
                            )
                          }
                        ]}
                      />
                    }
                  />
                </SearchableSetting>
              ) : null}

              {!appRailVisible ? (
                <>
                  <SearchableSetting
                    title={t(
                      'auto.components.settings.AppearancePane.e0f9902e18',
                      'Show tasks button'
                    )}
                    description={sidebarEntries[0]?.description}
                    keywords={sidebarEntries[0]?.keywords ?? ['tasks', 'sidebar', 'button']}
                  >
                    <SettingsSwitchRow
                      label={t(
                        'auto.components.settings.AppearancePane.e0f9902e18',
                        'Show tasks button'
                      )}
                      checked={settings.showTasksButton !== false}
                      onChange={() =>
                        updateSettings({ showTasksButton: !(settings.showTasksButton !== false) })
                      }
                    />
                  </SearchableSetting>

                  <SearchableSetting
                    title={t(
                      'auto.components.settings.AppearancePane.7be0027489',
                      'Show automations button'
                    )}
                    description={sidebarEntries[1]?.description}
                    keywords={
                      sidebarEntries[1]?.keywords ?? ['automations', 'automation', 'schedule']
                    }
                  >
                    <SettingsSwitchRow
                      label={t(
                        'auto.components.settings.AppearancePane.7be0027489',
                        'Show automations button'
                      )}
                      checked={settings.showAutomationsButton !== false}
                      onChange={() =>
                        updateSettings({
                          showAutomationsButton: !(settings.showAutomationsButton !== false)
                        })
                      }
                    />
                  </SearchableSetting>

                  <SearchableSetting
                    title={t(
                      'auto.components.settings.AppearancePane.d2b4ddbea0',
                      'Show Orca Mobile button'
                    )}
                    description={sidebarEntries[2]?.description}
                    keywords={sidebarEntries[2]?.keywords ?? ['mobile', 'phone', 'sidebar']}
                  >
                    <SettingsSwitchRow
                      label={t(
                        'auto.components.settings.AppearancePane.d2b4ddbea0',
                        'Show Orca Mobile button'
                      )}
                      // Explain the remaining Toolbox route so hiding the shortcut cannot imply feature removal.
                      description={t(
                        'auto.components.settings.AppearancePane.61d842eca0',
                        'Show the Orca Mobile shortcut in the sidebar. It remains available from Toolbox.'
                      )}
                      checked={settings.showMobileButton === true}
                      onChange={() =>
                        updateSettings({ showMobileButton: settings.showMobileButton !== true })
                      }
                    />
                  </SearchableSetting>
                </>
              ) : null}

              <SearchableSetting
                title={getShowPinnedWorktreesInGroupsEntry().title}
                description={getShowPinnedWorktreesInGroupsEntry().description}
                keywords={getShowPinnedWorktreesInGroupsEntry().keywords}
              >
                <SettingsSwitchRow
                  label={t(
                    'auto.components.settings.AppearancePane.showPinnedWorktreesInGroups.title',
                    'Also show pinned worktrees in their original lists'
                  )}
                  // This opt-in duplicates pinned worktrees into natural groups while preserving Pinned.
                  description={t(
                    'auto.components.settings.AppearancePane.showPinnedWorktreesInGroups.description',
                    'Pinned worktrees stay in Pinned and also appear in All, Project, Status, and PR.'
                  )}
                  checked={settings.showPinnedWorktreesInGroups === true}
                  onChange={() =>
                    updateSettings({
                      showPinnedWorktreesInGroups: !(settings.showPinnedWorktreesInGroups === true)
                    })
                  }
                />
              </SearchableSetting>
            </SettingsGroupSubsection>
          ) : null}

          {showFileExplorerAdvanced ? (
            <SettingsGroupSubsection
              title={t('auto.components.settings.AppearancePane.8e374ce9a3', 'File explorer')}
            >
              <SearchableSetting
                title={
                  layoutEntries[0]?.title ??
                  t('auto.components.settings.AppearancePane.7e958ee950', 'Show Git-ignored files')
                }
                description={layoutEntries[0]?.description}
                keywords={layoutEntries[0]?.keywords ?? ['git', 'gitignore', 'ignored']}
              >
                <SettingsSwitchRow
                  label={t(
                    'auto.components.settings.AppearancePane.7e958ee950',
                    'Show Git-ignored files'
                  )}
                  description={t(
                    'auto.components.settings.AppearancePane.gitIgnoredGlossary',
                    'Files matched by .gitignore.'
                  )}
                  checked={settings.showGitIgnoredFiles ?? true}
                  onChange={() =>
                    updateSettings({
                      showGitIgnoredFiles: !(settings.showGitIgnoredFiles ?? true)
                    })
                  }
                />
              </SearchableSetting>
              <SearchableSetting {...followSymlinkEntry}>
                <SettingsSwitchRow
                  label={followSymlinkEntry.title}
                  description={followSymlinkEntry.description}
                  checked={settings.followSymlinkedDirectories ?? false}
                  onChange={() =>
                    updateSettings({
                      followSymlinkedDirectories: !settings.followSymlinkedDirectories
                    })
                  }
                />
              </SearchableSetting>
            </SettingsGroupSubsection>
          ) : null}
        </SettingsGroupDisclosure>
      ) : null}
    </>
  )
}
