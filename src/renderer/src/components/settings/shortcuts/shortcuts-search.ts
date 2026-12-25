import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { isFloatingWorkspaceKeybindingActionId } from '../../../../../shared/settings/floating-workspace-cohort'
import { KEYBINDING_DEFINITIONS } from '../../../../../shared/keybindings/definitions'
import { getEffectiveKeybindingsForDefinition } from '../../../../../shared/keybindings/effective'
import type { KeybindingOverrides } from '../../../../../shared/keybindings/types'
import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { useAppStore } from '@/store/index'
import { isAgentTabKeybindingAllowed, localizeKeybindingDefinition } from './keybinding-title-copy'

export const getTerminalShortcutPolicySearchEntry = createLocalizedCatalog(
  (): SettingsSearchEntry => ({
    title: translate(
      'auto.components.settings.shortcuts.search.d6b5c7dd6d',
      'Shortcuts in terminal'
    ),
    description: translate(
      'auto.components.settings.shortcuts.search.ebd7d81e1d',
      'Choose whether Orca or the focused terminal wins when shortcuts overlap.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.ca6a0c2df7', 'shortcut'),
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.0ecba9aa5f', 'keyboard'),
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.7e3fc707aa', 'terminal'),
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.7f1b38f59a', 'tui'),
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.f1adebbe8c', 'shell'),
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.0f8cb15582', 'agent'),
      ...translateSearchKeyword('auto.components.settings.shortcuts.search.0ecfc47434', 'conflict'),
      ...translateSearchKeyword(
        'auto.components.settings.shortcuts.search.afda131738',
        'orca first'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.shortcuts.search.4811a8264a',
        'terminal first'
      )
    ]
  })
)

const getShortcutDefinitionSearchEntries = createLocalizedCatalog(() =>
  KEYBINDING_DEFINITIONS.map(localizeKeybindingDefinition).map((item) => ({
    actionId: item.id,
    searchEntry: {
      title: item.title,
      description: translate(
        'auto.components.settings.shortcuts.search.groupShortcut',
        '{{value0}} shortcut',
        { value0: item.group }
      ),
      keywords: [...item.searchKeywords]
    }
  }))
)

const DASHBOARD_TOGGLE_KEYBINDING_DEF = KEYBINDING_DEFINITIONS.find(
  (def) => def.id === 'dashboard.toggle'
)

/** Mirrors `shortcut-row-visibility.ts`: true when Agent Dashboard is active or has an explicit binding. */
export function isDashboardToggleShortcutVisible(
  agentDashboardEnabled: boolean,
  platform: NodeJS.Platform,
  keybindings: KeybindingOverrides
): boolean {
  return (
    agentDashboardEnabled ||
    (DASHBOARD_TOGGLE_KEYBINDING_DEF !== undefined &&
      getEffectiveKeybindingsForDefinition(DASHBOARD_TOGGLE_KEYBINDING_DEF, platform, keybindings)
        .length > 0)
  )
}

export function getShortcutsPaneSearchEntries(options?: {
  includeManagedBrowser?: boolean
  includeMobileEmulator?: boolean
  /** Fail-closed: inactive floating actions have no rows, so search must not find them. */
  includeFloatingWorkspace?: boolean
  /** Fail-closed: `view.plugins` is hidden when Cloud Compatibility is off. */
  includePlugins?: boolean
  /** Fail-closed: `dashboard.toggle` is hidden unless Agent Dashboard is active or bound. */
  includeAgentDashboard?: boolean
  /** External CLI agents opted into Pelago; defaults to current store settings (fail-closed `[]`). */
  enabledExternalAgents?: readonly TuiAgent[] | null
}): SettingsSearchEntry[] {
  const includeManagedBrowser = options?.includeManagedBrowser !== false
  const includeMobileEmulator = options?.includeMobileEmulator !== false
  const includeFloatingWorkspace = options?.includeFloatingWorkspace === true
  const includePlugins = options?.includePlugins === true
  const includeAgentDashboard = options?.includeAgentDashboard === true
  const enabledExternalAgents =
    options && 'enabledExternalAgents' in options && options.enabledExternalAgents !== undefined
      ? options.enabledExternalAgents
      : (useAppStore.getState().settings?.pelagoEnabledExternalAgents ?? [])
  return [
    ...getShortcutDefinitionSearchEntries()
      .filter(
        ({ actionId }) =>
          (includeManagedBrowser ||
            (actionId !== 'tab.newBrowser' && actionId !== 'tab.newBrowserSplitRight')) &&
          (includeMobileEmulator || actionId !== 'tab.newSimulator') &&
          (includeFloatingWorkspace || !isFloatingWorkspaceKeybindingActionId(actionId)) &&
          (includePlugins || actionId !== 'view.plugins') &&
          (includeAgentDashboard || actionId !== 'dashboard.toggle') &&
          isAgentTabKeybindingAllowed(actionId, enabledExternalAgents)
      )
      .map(({ searchEntry }) => searchEntry),
    getTerminalShortcutPolicySearchEntry()
  ]
}
