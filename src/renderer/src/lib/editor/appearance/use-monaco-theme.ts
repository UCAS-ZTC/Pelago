import { useEffect, useState } from 'react'
import { useDocumentDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { useForcedColorsPalette } from '@/hooks/theme/use-forced-colors-palette'
import { usePelagoBuiltInPalette } from '@/pelago-shell/pelago-atelier-preferences'
import { useCodeEditorThemeStore } from '@/store/appearance/code-editor-theme'
import {
  defineBuiltInPelagoMonacoThemes,
  isStaticBuiltInPelagoMonacoTheme,
  PELAGO_MONACO_THEME_DARK,
  PELAGO_MONACO_THEME_LIGHT
} from './code-editor-theme'

const definedThemes = new Set<string>()

type PluginMonacoTheme = NonNullable<ReturnType<typeof useCodeEditorThemeStore.getState>['monaco']>

// Why outside the hook: the React compiler cannot lower dynamic imports inside a hook.
async function definePluginMonacoTheme(theme: PluginMonacoTheme): Promise<void> {
  // Why lazy: surfaces that never show an editor must not load Monaco for a theme.
  const [monaco, data] = await Promise.all([
    import('monaco-editor'),
    import('@/lib/monaco-languages/markdown-monaco-theme-rules').then(
      ({ monacoThemeDataWithMarkdown }) => monacoThemeDataWithMarkdown(theme.data),
      // Why: markdown colors are extra; a failed chunk must not keep the theme undefined.
      () => theme.data
    )
  ])
  defineBuiltInPelagoMonacoThemes(monaco)
  monaco.editor.defineTheme(theme.name, data)
  definedThemes.add(theme.name)
}

/** The Monaco theme every editor surface uses: the editor or app theme's, else the built-in.
 *  `isDarkOverride` passes an already resolved app mode; a separate editor theme's base wins. */
export function useMonacoTheme(isDarkOverride?: boolean): string {
  const documentDark = useDocumentDarkTheme()
  const builtInPalette = usePelagoBuiltInPalette()
  const editorBase = useCodeEditorThemeStore((state) => state.override?.base)
  const isDark = editorBase ? editorBase === 'dark' : (isDarkOverride ?? documentDark)
  const pluginTheme = useCodeEditorThemeStore((state) => state.monaco)
  const forcedColors = useForcedColorsPalette()
  const [defined, setDefined] = useState(() => definedThemes)

  useEffect(() => {
    // Why forced colors / static built-in: high-contrast wins, and pelago-nebula-aura-* are
    // pre-registered synchronously in monaco-setup, so no async defineTheme swap is needed.
    if (
      forcedColors ||
      !pluginTheme ||
      isStaticBuiltInPelagoMonacoTheme(pluginTheme.name) ||
      definedThemes.has(pluginTheme.name)
    ) {
      return
    }
    let current = true
    void definePluginMonacoTheme(pluginTheme).then(() => {
      if (current) {
        setDefined(new Set(definedThemes))
      }
    })
    return () => {
      current = false
    }
  }, [forcedColors, pluginTheme])

  // Why: OS forced colors win over every theme; Monaco's high-contrast themes follow the OS canvas.
  if (forcedColors) {
    return forcedColors.dark ? 'hc-black' : 'hc-light'
  }
  const builtInTheme =
    builtInPalette === 'classic'
      ? isDark
        ? 'vs-dark'
        : 'vs'
      : isDark
        ? PELAGO_MONACO_THEME_DARK
        : PELAGO_MONACO_THEME_LIGHT
  // Explicit `isDarkOverride` callers (e.g. diff/preview surfaces) win over the document's static built-in theme unless an explicit editor theme override is set.
  if (
    !editorBase &&
    isDarkOverride !== undefined &&
    pluginTheme &&
    isStaticBuiltInPelagoMonacoTheme(pluginTheme.name)
  ) {
    return builtInTheme
  }
  // Why built-in Nebula Aura until pluginTheme is defined: never flash white `vs` on dark mode or switches.
  return pluginTheme &&
    (isStaticBuiltInPelagoMonacoTheme(pluginTheme.name) || defined.has(pluginTheme.name))
    ? pluginTheme.name
    : builtInTheme
}
