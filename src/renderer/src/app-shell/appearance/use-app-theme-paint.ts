import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type {
  AppliedPluginAppThemeSnapshotMap,
  AppliedPluginThemeSnapshot
} from '../../../../shared/plugins/appearance/applied-plugin-theme-snapshot'
import { resolveCanonicalBuiltInNebulaSelection } from '../../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import { MATCH_TERMINAL_APP_THEME } from '../../../../shared/plugins/appearance/plugin-theme-settings'
import type { PluginThemeRegistration } from '../../../../shared/plugins/artifacts/plugin-theme-artifact'
import { useAppStore } from '../../store'
import { usePluginThemeStore, usePluginThemes } from '../../store/plugins/appearance/plugin-themes'
import { useDocumentDarkTheme, useSettingsDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import {
  applyPelagoBuiltInPaletteToDocument,
  getPelagoBuiltInPalette,
  syncPelagoBuiltInPaletteFromSettings,
  usePelagoBuiltInPalette
} from '@/pelago-shell/pelago-atelier-preferences'
import {
  applyCachedPluginAppTheme,
  applyDocumentTheme,
  applyPluginAppTheme,
  readCachedPluginAppTheme,
  resolveDocumentTheme
} from './document-theme'
import { browserColorProbe } from './plugin-theme-tokens'
import {
  resolvePaintedTheme,
  synthesizeTerminalAppTheme,
  type TerminalAppTheme
} from './terminal-app-theme'

/** The Match Terminal app theme while the requested mode's slot selects it, else null. */
function useTerminalAppTheme(selected: boolean): TerminalAppTheme | null {
  const systemPrefersDark = useSystemPrefersDark()
  // Why only these fields: unrelated settings writes must not re-derive and repaint the theme.
  const inputs = useAppStore(
    useShallow((s) =>
      selected && s.settings
        ? {
            theme: s.settings.theme,
            terminalThemeDark: s.settings.terminalThemeDark,
            terminalThemeLight: s.settings.terminalThemeLight,
            terminalUseSeparateLightTheme: s.settings.terminalUseSeparateLightTheme,
            terminalCustomThemes: s.settings.terminalCustomThemes,
            terminalPluginPalettes: s.settings.terminalPluginPalettes,
            pluginSystemEnabled: s.settings.pluginSystemEnabled,
            disabledPlugins: s.settings.disabledPlugins,
            terminalColorOverrides: s.settings.terminalColorOverrides,
            terminalColorOverridesLight: s.settings.terminalColorOverridesLight
          }
        : null
    )
  )
  return useMemo(
    () =>
      inputs ? synthesizeTerminalAppTheme(inputs, systemPrefersDark, browserColorProbe) : null,
    [inputs, systemPrefersDark]
  )
}

export type AppThemePaintState = {
  theme: GlobalSettings['theme'] | undefined
  dark: boolean
  requestedDark: boolean
  appTheme: TerminalAppTheme | PluginThemeRegistration | null
  pluginTheme: PluginThemeRegistration | null
  pluginThemes: PluginThemeRegistration[]
  pluginThemesLoaded: boolean
  ready: boolean
  /** The tokens the app theme painted, after its contrast check. */
  appPainted: RefObject<Readonly<Record<string, string>>>
  builtInPalette: 'archipelago' | 'classic'
}

export type UseAppThemePaintOptions = {
  /** Only the main window publishes its painted plugin theme snapshot to main for companion windows. */
  publishSnapshot?: boolean
}

/** Paints the document in the selected app theme (a plugin's or Match Terminal's) and its mode.
 *  Every Orca window runs this, so pop-outs follow the main window's theme. */
export function useAppThemePaint(options?: UseAppThemePaintOptions): AppThemePaintState {
  const publishSnapshot = options?.publishSnapshot === true
  const theme = useAppStore((s) => s.settings?.theme)
  const requestedDark = useSettingsDarkTheme()
  const dark = useDocumentDarkTheme()
  const builtInPalette = usePelagoBuiltInPalette()
  const rawSelected = useAppStore((s) =>
    requestedDark ? s.settings?.pluginAppThemeDark : s.settings?.pluginAppThemeLight
  )
  const selected =
    builtInPalette !== 'classic' && resolveCanonicalBuiltInNebulaSelection(rawSelected)
      ? null
      : rawSelected
  const pluginThemes = usePluginThemes()
  const matchTerminal = selected === MATCH_TERMINAL_APP_THEME
  const terminalTheme = useTerminalAppTheme(matchTerminal)
  // Why find by id: a disabled or removed plugin drops out of the list, which restores built-in colors.
  const pluginTheme =
    pluginThemes.find((entry) => entry.id === selected && (entry.base === 'dark') === dark) ?? null
  const appTheme = matchTerminal ? terminalTheme : pluginTheme
  // Why Match Terminal needn't wait: it derives from settings alone, not the plugin list.
  const pluginThemesLoaded = usePluginThemeStore((s) => s.loaded)
  const ready = matchTerminal || pluginThemesLoaded
  const appPainted = useRef<Readonly<Record<string, string>>>({})

  useEffect(() => {
    if (theme) {
      // Why the painted mode: Match Terminal may show a terminal theme of the other mode.
      applyDocumentTheme(dark ? 'dark' : 'light')
    }
  }, [theme, dark])

  useEffect(() => {
    // Why wait for the list: until it loads, the startup cache is still the right paint.
    // Why theme & builtInPalette too: contrast is checked against the active built-in palette snapshot.
    if (ready && theme) {
      const painted = applyPluginAppTheme(appTheme)
      appPainted.current = painted
      if (publishSnapshot && typeof window !== 'undefined') {
        const slot = requestedDark ? 'dark' : 'light'
        const snapshot: AppliedPluginThemeSnapshot | null = appTheme
          ? { id: appTheme.id, revision: appTheme.revision, base: appTheme.base, tokens: painted }
          : null
        void window.api?.plugins
          ?.setAppliedAppThemeSnapshot?.({ slot, snapshot })
          ?.catch(() => undefined)
      }
    }
  }, [appTheme, builtInPalette, publishSnapshot, ready, requestedDark, theme, dark])

  return {
    theme,
    dark,
    requestedDark,
    appTheme,
    pluginTheme,
    pluginThemes,
    pluginThemesLoaded,
    ready,
    appPainted,
    builtInPalette
  }
}

/** First paint of a companion window (pop-out / Space): applies its persisted built-in palette,
 *  mode, and main's active plugin app theme snapshot synchronously before React renders. */
export function applyStartupAppTheme(settings: GlobalSettings | null): void {
  const painted = resolvePaintedTheme(settings)
  const paintedDark = resolveDocumentTheme(painted)
  const palette = settings
    ? syncPelagoBuiltInPaletteFromSettings(settings.appearanceBuiltInPalette, paintedDark)
    : getPelagoBuiltInPalette()
  applyDocumentTheme(painted, { disableTransitions: false })
  applyPelagoBuiltInPaletteToDocument(palette, paintedDark)

  const requestedDark = resolveDocumentTheme(settings?.theme ?? 'system')
  const rawSelected = requestedDark ? settings?.pluginAppThemeDark : settings?.pluginAppThemeLight
  const selected =
    palette !== 'classic' && resolveCanonicalBuiltInNebulaSelection(rawSelected)
      ? null
      : rawSelected
  const slot = requestedDark ? 'dark' : 'light'
  let snapshotMap: AppliedPluginAppThemeSnapshotMap | null = null
  try {
    snapshotMap = window.api?.plugins?.getAppliedAppThemeSnapshotSync?.() ?? null
  } catch {
    snapshotMap = null
  }
  if (snapshotMap !== null && Object.hasOwn(snapshotMap, slot)) {
    const hostSnapshot = snapshotMap[slot] ?? null
    if (
      hostSnapshot &&
      selected &&
      hostSnapshot.id === selected &&
      (hostSnapshot.base === 'dark') === paintedDark
    ) {
      applyCachedPluginAppTheme(hostSnapshot)
    } else {
      // Authoritative null from main (e.g. plugin disabled): clear stale partition cache instead of flashing it.
      applyPluginAppTheme(null)
    }
    return
  }
  if (!selected) {
    return
  }
  const cached = readCachedPluginAppTheme()
  if (cached && cached.id === selected && (cached.base === 'dark') === paintedDark) {
    applyCachedPluginAppTheme(cached)
  }
}
