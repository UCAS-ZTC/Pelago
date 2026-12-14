import { describe, expect, it } from 'vitest'
import { getKeybindingDefinition } from '../../../../../shared/keybindings/definitions'
import type {
  KeybindingDefinition,
  KeybindingOverrides
} from '../../../../../shared/keybindings/types'
import { buildShortcutRowVisibility } from './shortcut-row-visibility'

function requireDashboardDefinition(): KeybindingDefinition {
  const definition = getKeybindingDefinition('dashboard.toggle')
  if (!definition) {
    throw new Error('dashboard.toggle must stay registered')
  }
  return definition
}

const dashboard = requireDashboardDefinition()

function dashboardRow(agentDashboardEnabled: boolean, keybindings: KeybindingOverrides) {
  const { shortcutRows } = buildShortcutRowVisibility({
    groups: [{ title: 'Global', items: [dashboard] }],
    keybindings,
    conflictByAction: new Map(),
    terminalShortcutPolicy: 'orca-first',
    platform: 'darwin',
    managedBrowserCreationEnabled: true,
    mobileEmulatorCreationEnabled: true,
    agentDashboardEnabled,
    settingsSearchQuery: '',
    shortcutQuery: '',
    shortcutFilter: 'all'
  })
  return shortcutRows.find((row) => row.item.id === 'dashboard.toggle')
}

describe('buildShortcutRowVisibility for the Agent Dashboard row', () => {
  const saved = { 'dashboard.toggle': ['Mod+Alt+Shift+J'] }

  it('lists the editable row while the dashboard is on', () => {
    expect(dashboardRow(true, {})).toMatchObject({ clearOnly: false })
    expect(dashboardRow(true, saved)).toMatchObject({ clearOnly: false, modified: true })
  })

  it('hides the row while off when nothing is saved, so an inert action cannot be bound', () => {
    expect(dashboardRow(false, {})).toBeUndefined()
  })

  it('keeps a saved chord as a clear-only row while off, without a terminal status', () => {
    expect(dashboardRow(false, saved)).toMatchObject({
      clearOnly: true,
      modified: true,
      effective: ['Mod+Alt+Shift+J'],
      terminalStatus: undefined
    })
  })
})

describe('buildShortcutRowVisibility for cloud-quarantined view.plugins', () => {
  const pluginsDef = getKeybindingDefinition('view.plugins')
  if (!pluginsDef) {
    throw new Error('view.plugins must stay registered')
  }

  function pluginsRow(cloudCompatEnabled: boolean) {
    const { shortcutRows } = buildShortcutRowVisibility({
      groups: [{ title: 'Navigation', items: [pluginsDef!] }],
      keybindings: {},
      conflictByAction: new Map(),
      terminalShortcutPolicy: 'orca-first',
      platform: 'win32',
      managedBrowserCreationEnabled: true,
      mobileEmulatorCreationEnabled: true,
      agentDashboardEnabled: true,
      cloudCompatEnabled,
      settingsSearchQuery: '',
      shortcutQuery: '',
      shortcutFilter: 'all'
    })
    return shortcutRows.find((row) => row.item.id === 'view.plugins')
  }

  it('hides view.plugins when pelagoCloudCompatEnabled is false', () => {
    expect(pluginsRow(false)).toBeUndefined()
  })

  it('shows view.plugins when pelagoCloudCompatEnabled is true', () => {
    expect(pluginsRow(true)).toMatchObject({ item: { id: 'view.plugins' } })
  })
})
