// Applies Nebula Aura Light/Violet theme and reduced-effects attributes to secondary floating surfaces
// (Quick Chat and PiP Monitor) using only their minimal least-privilege snapshot payload.
import type { WindowSurfaceAppearance } from '../../../../shared/window-surfaces/quick-chat-types'
import { normalizeUiLanguage } from '../../../../shared/i18n/ui-language'
import { setRendererUiLanguage } from '@/i18n/i18n'

export function applyWindowSurfaceAppearance(appearance: WindowSurfaceAppearance): void {
  const root = document.documentElement
  const isDark =
    appearance.theme === 'dark' ||
    (appearance.theme === 'system' && appearance.shouldUseDarkColors)

  root.classList.toggle('dark', isDark)
  root.classList.toggle('light', !isDark)
  if (appearance.palette === 'classic') {
    root.setAttribute('data-pelago-theme', 'classic')
  } else {
    root.removeAttribute('data-pelago-theme')
  }
  root.classList.toggle('reduce-visual-effects', appearance.reduceVisualEffects)
  root.setAttribute('data-orca-scrollbars', 'sleek')

  const normalized = normalizeUiLanguage(appearance.uiLanguage)
  void setRendererUiLanguage(normalized).catch(() => undefined)
}
