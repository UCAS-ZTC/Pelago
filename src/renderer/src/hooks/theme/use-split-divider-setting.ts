import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import {
  DEFAULT_TERMINAL_DIVIDER_DARK,
  DEFAULT_TERMINAL_DIVIDER_LIGHT,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT
} from '../../../../shared/terminal-themes/terminal-theme-defaults'
import { selectTerminalTheme } from '../../../../shared/terminal-themes/terminal-theme-selection'

const DEFAULT_LIGHT_DIVIDERS = new Set([
  DEFAULT_TERMINAL_DIVIDER_LIGHT,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT
])
const DEFAULT_DARK_DIVIDERS = new Set([
  DEFAULT_TERMINAL_DIVIDER_DARK,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK
])

/**
 * A divider color changed from its default also paints tab-group splits, above any theme token;
 * current and legacy defaults stay unset so the built-in 3:1 split color (or the theme's) shows.
 */
export function useSplitDividerSetting(): void {
  const systemPrefersDark = useSystemPrefersDark()
  // Why the terminal's variant, not the app mode: it is the one field Settings shows, and the one panes paint.
  const light = useAppStore((s) =>
    s.settings ? selectTerminalTheme(s.settings, systemPrefersDark).useLightVariant : false
  )
  const color = useAppStore((s) =>
    light ? s.settings?.terminalDividerColorLight : s.settings?.terminalDividerColorDark
  )
  useEffect(() => {
    const style = document.documentElement.style
    const value = color?.trim()
    const defaults = light ? DEFAULT_LIGHT_DIVIDERS : DEFAULT_DARK_DIVIDERS
    if (value && !defaults.has(value.toLowerCase()) && CSS.supports('color', value)) {
      style.setProperty('--split-divider-setting', value)
    } else {
      style.removeProperty('--split-divider-setting')
    }
  }, [color, light])
}
