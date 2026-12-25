import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { resolveCanonicalBuiltInNebulaSelection } from '../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import { hasTerminalColorOverrides } from '../../../shared/terminal-themes/terminal-color-overrides'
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

export type NebulaAuraDefaultsMigrationPatch = Partial<
  Pick<
    GlobalSettings,
    | 'terminalThemeDark'
    | 'terminalThemeLight'
    | 'terminalDividerColorDark'
    | 'terminalDividerColorLight'
    | 'pluginAppTheme'
    | 'pluginAppThemeLight'
    | 'pluginAppThemeDark'
    | 'editorThemeLight'
    | 'editorThemeDark'
    | 'terminalNebulaAuraDefaultsMigrated'
  >
>

/** One-shot lossless upgrade from legacy Ghostty/Tango/zinc defaults and redundant Nebula Aura
 *  Light/Violet plugin IDs to Pelago's built-in Nebula Aura defaults, leaving custom themes and
 *  slots with custom color overrides intact. */
export function migrateNebulaAuraDefaults(settings: Partial<GlobalSettings> | undefined): {
  settings: NebulaAuraDefaultsMigrationPatch
  needsSave: boolean
} {
  if (settings?.terminalNebulaAuraDefaultsMigrated === true) {
    return { settings: {}, needsSave: false }
  }
  const patch: NebulaAuraDefaultsMigrationPatch = {
    terminalNebulaAuraDefaultsMigrated: true
  }

  const darkTheme = settings?.terminalThemeDark
  const lightTheme = settings?.terminalThemeLight
  const hasDarkOverrides = hasTerminalColorOverrides(settings ?? {}, 'dark')
  const hasLightOverrides = hasTerminalColorOverrides(settings ?? {}, 'light')

  const canonicalDark = resolveCanonicalBuiltInNebulaSelection(darkTheme)
  if (canonicalDark) {
    patch.terminalThemeDark = canonicalDark.terminalThemeName
  } else if (darkTheme === LEGACY_DEFAULT_TERMINAL_THEME_DARK && !hasDarkOverrides) {
    patch.terminalThemeDark = DEFAULT_TERMINAL_THEME_DARK
  }

  const canonicalLight = resolveCanonicalBuiltInNebulaSelection(lightTheme)
  if (canonicalLight) {
    patch.terminalThemeLight = canonicalLight.terminalThemeName
  } else if (
    (lightTheme === LEGACY_DEFAULT_TERMINAL_THEME_LIGHT ||
      (!lightTheme && darkTheme === LEGACY_DEFAULT_TERMINAL_THEME_DARK)) &&
    !hasLightOverrides
  ) {
    patch.terminalThemeLight = DEFAULT_TERMINAL_THEME_LIGHT
  }

  if (
    typeof settings?.terminalDividerColorDark === 'string' &&
    settings.terminalDividerColorDark.trim().toLowerCase() === LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK
  ) {
    patch.terminalDividerColorDark = DEFAULT_TERMINAL_DIVIDER_DARK
  }
  if (
    typeof settings?.terminalDividerColorLight === 'string' &&
    settings.terminalDividerColorLight.trim().toLowerCase() ===
      LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT
  ) {
    patch.terminalDividerColorLight = DEFAULT_TERMINAL_DIVIDER_LIGHT
  }

  if (resolveCanonicalBuiltInNebulaSelection(settings?.pluginAppThemeLight)) {
    patch.pluginAppThemeLight = null
  }
  if (resolveCanonicalBuiltInNebulaSelection(settings?.pluginAppThemeDark)) {
    patch.pluginAppThemeDark = null
  }
  if (resolveCanonicalBuiltInNebulaSelection(settings?.pluginAppTheme)) {
    patch.pluginAppTheme = null
  }
  if (resolveCanonicalBuiltInNebulaSelection(settings?.editorThemeLight)) {
    patch.editorThemeLight = null
  }
  if (resolveCanonicalBuiltInNebulaSelection(settings?.editorThemeDark)) {
    patch.editorThemeDark = null
  }

  return { settings: patch, needsSave: true }
}
