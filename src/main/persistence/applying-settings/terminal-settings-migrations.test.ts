import { describe, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { MATCH_TERMINAL_APP_THEME } from '../../../shared/plugins/appearance/plugin-theme-settings'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  DEFAULT_TERMINAL_DIVIDER_DARK,
  DEFAULT_TERMINAL_DIVIDER_LIGHT,
  DEFAULT_TERMINAL_THEME_DARK,
  DEFAULT_TERMINAL_THEME_LIGHT,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT,
  LEGACY_DEFAULT_TERMINAL_THEME_DARK,
  LEGACY_DEFAULT_TERMINAL_THEME_LIGHT
} from '../../../shared/terminal-themes/terminal-theme-defaults'
import { normalizeLoadedGlobalSettings } from '../loading-store/profile-loading/normalize-loaded-global-settings'
import { prepareLoadedProfileSettings } from '../loading-store/profile-loading/prepare-loaded-profile-settings'
import { prepareLoadedTerminalSettings } from '../loading-store/profile-loading/prepare-loaded-terminal-settings'
import { stampDefaultOnMigrationGuards } from './default-on-migration-guards'
import {
  migrateNebulaAuraDefaults,
  stripRetiredGlobalSettings
} from './terminal-settings-migrations'

it("drops only an Antigravity Command whose program is Orca's deleted agy copy", () => {
  const orcaCopies = [
    '/Users/me/Library/Application\\ Support/orca/agent-runtimes/agy/1.5.16/agy',
    '"/home/me/.config/orca/agent-runtimes/agy/1.5.16/agy" --verbose',
    'NO_COLOR=1 /home/me/.config/orca/agent-runtimes/agy/1.5.16/agy',
    '& "C:\\Users\\me\\AppData\\Roaming\\orca\\agent-runtimes\\agy\\1.5.16\\agy.exe"'
  ]
  for (const antigravity of orcaCopies) {
    const stored = {
      agentCmdOverrides: { antigravity, claude: '/opt/claude' },
      antigravityManagedAgyEnabled: false,
      antigravityUsageEnabled: false
    }
    expect(stripRetiredGlobalSettings(stored)).toEqual({
      agentCmdOverrides: { claude: '/opt/claude' }
    })
  }
  for (const antigravity of [
    '/Users/me/.local/bin/agy',
    'agy --log-file /tmp/agent-runtimes/agy/1.5.16/agy'
  ]) {
    const own = { agentCmdOverrides: { antigravity } }
    expect(stripRetiredGlobalSettings(own)).toEqual(own)
  }
})

describe('migrateNebulaAuraDefaults', () => {
  it('migrates legacy Ghostty/Tango terminal themes and zinc divider defaults once', () => {
    const result = migrateNebulaAuraDefaults({
      terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK,
      terminalThemeLight: LEGACY_DEFAULT_TERMINAL_THEME_LIGHT,
      terminalDividerColorDark: LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK.toUpperCase(),
      terminalDividerColorLight: LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT.toUpperCase()
    })

    expect(result).toEqual({
      needsSave: true,
      settings: {
        terminalThemeDark: DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: DEFAULT_TERMINAL_THEME_LIGHT,
        terminalDividerColorDark: DEFAULT_TERMINAL_DIVIDER_DARK,
        terminalDividerColorLight: DEFAULT_TERMINAL_DIVIDER_LIGHT,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })
  })

  it('migrates Ghostty dark when legacy light theme is empty or absent', () => {
    const result = migrateNebulaAuraDefaults({
      terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK,
      terminalThemeLight: ''
    })

    expect(result).toEqual({
      needsSave: true,
      settings: {
        terminalThemeDark: DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: DEFAULT_TERMINAL_THEME_LIGHT,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })
  })

  it('preserves user-customized third-party themes and custom divider hexes untouched', () => {
    const result = migrateNebulaAuraDefaults({
      terminalThemeDark: 'Dracula',
      terminalThemeLight: 'Catppuccin Latte',
      terminalDividerColorDark: '#ff5555',
      terminalDividerColorLight: '#22aa88',
      pluginAppThemeLight: 'plugin:acme.pack/solar-light',
      pluginAppThemeDark: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-midnight',
      editorThemeDark: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-dark'
    })

    expect(result).toEqual({
      needsSave: true,
      settings: {
        terminalNebulaAuraDefaultsMigrated: true
      }
    })
  })

  it('skips migration completely when terminalNebulaAuraDefaultsMigrated is already true', () => {
    const result = migrateNebulaAuraDefaults({
      terminalNebulaAuraDefaultsMigrated: true,
      terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK,
      terminalThemeLight: LEGACY_DEFAULT_TERMINAL_THEME_LIGHT,
      terminalDividerColorDark: LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK,
      terminalDividerColorLight: LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT,
      pluginAppThemeDark: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-violet'
    })

    expect(result).toEqual({
      needsSave: false,
      settings: {}
    })
  })

  it('normalizes redundant marketplace Nebula Aura Light/Violet plugin IDs with both / and : separators', () => {
    const slashResult = migrateNebulaAuraDefaults({
      terminalThemeDark: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-violet',
      terminalThemeLight: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-light',
      pluginAppThemeDark: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-violet',
      pluginAppThemeLight: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-light',
      pluginAppTheme: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-violet',
      editorThemeDark: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-violet',
      editorThemeLight: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-light'
    })

    expect(slashResult).toEqual({
      needsSave: true,
      settings: {
        terminalThemeDark: DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: DEFAULT_TERMINAL_THEME_LIGHT,
        pluginAppThemeDark: null,
        pluginAppThemeLight: null,
        pluginAppTheme: null,
        editorThemeDark: null,
        editorThemeLight: null,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })

    const colonResult = migrateNebulaAuraDefaults({
      terminalThemeDark: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-violet',
      terminalThemeLight: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-light',
      pluginAppThemeDark: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-violet',
      editorThemeLight: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-light'
    })

    expect(colonResult).toEqual({
      needsSave: true,
      settings: {
        terminalThemeDark: DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: DEFAULT_TERMINAL_THEME_LIGHT,
        pluginAppThemeDark: null,
        editorThemeLight: null,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })
  })

  it('stamps terminalNebulaAuraDefaultsMigrated guard on explicit terminal theme or divider writes', () => {
    for (const update of [
      { terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK },
      { terminalThemeLight: LEGACY_DEFAULT_TERMINAL_THEME_LIGHT },
      { terminalDividerColorDark: LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK },
      { terminalDividerColorLight: LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT },
      { terminalNebulaAuraDefaultsMigrated: false }
    ] as Partial<GlobalSettings>[]) {
      const sanitized: Partial<GlobalSettings> = { ...update }
      stampDefaultOnMigrationGuards(update, sanitized)
      expect(sanitized.terminalNebulaAuraDefaultsMigrated).toBe(true)
    }
  })

  it('migrates dark and light slots independently and skips slots with custom terminalColorOverrides (P1 #6)', () => {
    // Customized dark + legacy light -> migrates light slot alone.
    expect(
      migrateNebulaAuraDefaults({
        terminalThemeDark: 'Dracula',
        terminalThemeLight: LEGACY_DEFAULT_TERMINAL_THEME_LIGHT
      })
    ).toEqual({
      needsSave: true,
      settings: {
        terminalThemeLight: DEFAULT_TERMINAL_THEME_LIGHT,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })

    // Legacy dark + customized light -> migrates dark slot alone.
    expect(
      migrateNebulaAuraDefaults({
        terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: 'Solarized Light'
      })
    ).toEqual({
      needsSave: true,
      settings: {
        terminalThemeDark: DEFAULT_TERMINAL_THEME_DARK,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })

    // Custom dark color overrides protect dark base theme while untouched light migrates.
    expect(
      migrateNebulaAuraDefaults({
        terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: LEGACY_DEFAULT_TERMINAL_THEME_LIGHT,
        terminalColorOverrides: { background: '#101010' },
        terminalColorOverridesLight: {}
      })
    ).toEqual({
      needsSave: true,
      settings: {
        terminalThemeLight: DEFAULT_TERMINAL_THEME_LIGHT,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })

    // Custom light color overrides protect light base theme while untouched dark migrates.
    expect(
      migrateNebulaAuraDefaults({
        terminalThemeDark: LEGACY_DEFAULT_TERMINAL_THEME_DARK,
        terminalThemeLight: LEGACY_DEFAULT_TERMINAL_THEME_LIGHT,
        terminalColorOverrides: {},
        terminalColorOverridesLight: { foreground: '#222222' }
      })
    ).toEqual({
      needsSave: true,
      settings: {
        terminalThemeDark: DEFAULT_TERMINAL_THEME_DARK,
        terminalNebulaAuraDefaultsMigrated: true
      }
    })
  })

  it('keeps legacy match-terminal sidebar migration intact when normalizing redundant Nebula plugin slots (P1 #6)', () => {
    const baseState = getDefaultPersistedState('/Users/test')
    const parsed = {
      ...baseState,
      settings: {
        ...baseState.settings,
        terminalNebulaAuraDefaultsMigrated: undefined,
        leftSidebarAppearanceMode: 'match-terminal' as const,
        pluginAppThemeLight: 'plugin:stablyai.orca-nebula-aura-theme/nebula-aura-light' as const,
        pluginAppThemeDark: null
      }
    }
    const terminal = prepareLoadedTerminalSettings(parsed, () => {})
    const profile = prepareLoadedProfileSettings(parsed, terminal.defaults, () => {})
    const normalized = normalizeLoadedGlobalSettings(parsed, terminal, profile)

    expect(normalized.terminalNebulaAuraDefaultsMigrated).toBe(true)
    expect(normalized.leftSidebarAppearanceMode).toBe('match-terminal')
    expect(normalized.pluginAppThemeLight).toBe(MATCH_TERMINAL_APP_THEME)
    expect(normalized.pluginAppThemeDark).toBe(MATCH_TERMINAL_APP_THEME)
  })
})
