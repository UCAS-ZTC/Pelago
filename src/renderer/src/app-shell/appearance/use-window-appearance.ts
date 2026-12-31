import { useEffect, useRef, useState } from 'react'
import type { AppliedPluginAppThemeSnapshotMap } from '../../../../shared/plugins/appearance/applied-plugin-theme-snapshot'
import { resolveCanonicalBuiltInNebulaSelection } from '../../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import { useSplitDividerSetting } from '@/hooks/theme/use-split-divider-setting'
import {
  applyPelagoBuiltInPaletteToDocument,
  migrateLegacyBuiltInPaletteToSettings,
  syncPelagoBuiltInPaletteFromSettings
} from '@/pelago-shell/pelago-atelier-preferences'
import {
  findCodeEditorTheme,
  paintCodeEditorColors,
  resolveCodeEditorTheme
} from '@/lib/editor/appearance/code-editor-theme'
import { useCodeEditorThemeStore } from '@/store/appearance/code-editor-theme'
import { useAppStore } from '@/store/index'
import { applyCachedPluginAppTheme, applyPluginAppTheme } from './document-theme'
import { browserColorProbe } from './plugin-theme-tokens'
import { useAppThemePaint, type AppThemePaintState } from './use-app-theme-paint'

export type UseWindowAppearanceOptions = {
  /** True only in the main window, which publishes painted plugin theme snapshots to companion windows. */
  publishSnapshot?: boolean
  /** True only in the main window, which performs one-shot migration of legacy localStorage palette choice. */
  migrateLegacyPalette?: boolean
}

function readInitialHostSnapshotMap(
  publishSnapshot: boolean
): AppliedPluginAppThemeSnapshotMap | null {
  if (publishSnapshot || typeof window === 'undefined') {
    return null
  }
  try {
    return window.api?.plugins?.getAppliedAppThemeSnapshotSync?.() ?? null
  } catch {
    return null
  }
}

/** Shared cross-window appearance pipeline for the main window, dashboard pop-out, and Space window:
 *  syncs persisted built-in palette, `data-pelago-theme`, split divider override, plugin app theme
 *  snapshots, and Monaco / code-editor theme tokens. */
export function useWindowAppearance(options?: UseWindowAppearanceOptions): AppThemePaintState {
  const publishSnapshot = options?.publishSnapshot === true
  const migrateLegacyPalette = options?.migrateLegacyPalette === true
  const persistedPalette = useAppStore((s) => s.settings?.appearanceBuiltInPalette)
  const settingsLoaded = useAppStore((s) => s.settings !== null)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const legacyPaletteMigratedRef = useRef(false)
  const [hostSnapshotMap, setHostSnapshotMap] = useState<AppliedPluginAppThemeSnapshotMap | null>(
    () => readInitialHostSnapshotMap(publishSnapshot)
  )
  const [hostSnapshotRevision, setHostSnapshotRevision] = useState(0)
  const lastAppliedHostKeyRef = useRef<string | null>(null)

  const paint = useAppThemePaint({ publishSnapshot })
  const {
    theme,
    dark,
    requestedDark,
    appTheme,
    pluginThemes,
    pluginThemesLoaded,
    ready,
    appPainted,
    builtInPalette
  } = paint

  const rawSelectedAppTheme = useAppStore((s) =>
    requestedDark ? s.settings?.pluginAppThemeDark : s.settings?.pluginAppThemeLight
  )
  const selectedAppTheme =
    builtInPalette !== 'classic' && resolveCanonicalBuiltInNebulaSelection(rawSelectedAppTheme)
      ? null
      : (rawSelectedAppTheme ?? null)
  const activeSlot: 'light' | 'dark' = requestedDark ? 'dark' : 'light'
  const hasAuthoritativeHostSlot =
    !publishSnapshot && hostSnapshotMap !== null && Object.hasOwn(hostSnapshotMap, activeSlot)
  const authoritativeHostSnapshot = hasAuthoritativeHostSlot
    ? (hostSnapshotMap[activeSlot] ?? null)
    : undefined

  useEffect(() => {
    if (!settingsLoaded) {
      return
    }
    if (migrateLegacyPalette && !legacyPaletteMigratedRef.current) {
      legacyPaletteMigratedRef.current = true
      migrateLegacyBuiltInPaletteToSettings(
        { appearanceBuiltInPalette: persistedPalette },
        updateSettings
      )
      return
    }
    syncPelagoBuiltInPaletteFromSettings(persistedPalette, dark)
  }, [dark, migrateLegacyPalette, persistedPalette, settingsLoaded, updateSettings])

  useEffect(() => {
    applyPelagoBuiltInPaletteToDocument(builtInPalette, dark)
  }, [builtInPalette, dark])

  useSplitDividerSetting()

  // Companion windows subscribe directly to main's painted plugin theme snapshot and keep the latest map in state
  // so broadcasts arriving before settings:changed are reconciled instead of dropped.
  useEffect(() => {
    if (publishSnapshot || typeof window === 'undefined') {
      return
    }
    const offAppliedThemeChanged = window.api?.plugins?.onAppliedThemeChanged?.((snapshotMap) => {
      setHostSnapshotMap(snapshotMap)
    })
    return () => {
      offAppliedThemeChanged?.()
    }
  }, [publishSnapshot])

  useEffect(() => {
    if (!hasAuthoritativeHostSlot) {
      return
    }
    if (authoritativeHostSnapshot === null) {
      const nextKey = `${activeSlot}:null:${builtInPalette}:${dark}`
      // Main authoritatively cleared this slot (e.g. plugin disabled or cleared before settings:changed).
      if (lastAppliedHostKeyRef.current !== nextKey || appTheme !== null) {
        applyPluginAppTheme(null)
        appPainted.current = {}
        lastAppliedHostKeyRef.current = nextKey
        setHostSnapshotRevision((prev) => prev + 1)
      }
      return
    }
    if (
      authoritativeHostSnapshot &&
      (authoritativeHostSnapshot.base === 'dark') === dark &&
      authoritativeHostSnapshot.id === selectedAppTheme
    ) {
      const nextKey = `${activeSlot}:${authoritativeHostSnapshot.id}:${authoritativeHostSnapshot.revision}:${authoritativeHostSnapshot.base}:${builtInPalette}:${dark}:${JSON.stringify(authoritativeHostSnapshot.tokens)}`
      if (lastAppliedHostKeyRef.current !== nextKey) {
        applyCachedPluginAppTheme(authoritativeHostSnapshot)
        appPainted.current = authoritativeHostSnapshot.tokens
        lastAppliedHostKeyRef.current = nextKey
        setHostSnapshotRevision((prev) => prev + 1)
      }
    }
  }, [
    activeSlot,
    appPainted,
    appTheme,
    authoritativeHostSnapshot,
    builtInPalette,
    dark,
    hasAuthoritativeHostSlot,
    ready,
    selectedAppTheme,
    theme
  ])

  const editorTheme = findCodeEditorTheme(
    useAppStore((s) => (dark ? s.settings?.editorThemeDark : s.settings?.editorThemeLight)),
    pluginThemes,
    builtInPalette
  )

  // Why after useAppThemePaint: a followed editor reads the colors it just painted. Built-in
  // choices resolve before the plugin list loads; a plugin choice follows the app until then.
  useEffect(() => {
    if (!theme) {
      return
    }
    const effectiveAppTheme =
      hasAuthoritativeHostSlot && authoritativeHostSnapshot === null
        ? null
        : (appTheme ??
          (hasAuthoritativeHostSlot &&
          authoritativeHostSnapshot &&
          (authoritativeHostSnapshot.base === 'dark') === dark &&
          authoritativeHostSnapshot.id === selectedAppTheme
            ? authoritativeHostSnapshot
            : null))
    const computed = getComputedStyle(document.documentElement)
    const codeEditorTheme = resolveCodeEditorTheme({
      dark,
      appTheme: effectiveAppTheme,
      selected: editorTheme,
      appPainted: appPainted.current,
      readDocument: (token) => computed.getPropertyValue(token),
      probe: browserColorProbe,
      builtInPalette
    })
    paintCodeEditorColors(codeEditorTheme.override)
    useCodeEditorThemeStore.setState(codeEditorTheme)
  }, [
    appTheme,
    appPainted,
    authoritativeHostSnapshot,
    builtInPalette,
    editorTheme,
    hasAuthoritativeHostSlot,
    hostSnapshotRevision,
    pluginThemesLoaded,
    selectedAppTheme,
    theme,
    dark
  ])

  return paint
}
