// Mirrors live Nebula Aura Light / Nebula Aura Violet CSS semantic tokens into the sandboxed widget iframe.

export const GENERATIVE_WIDGET_THEME_TOKENS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--border',
  '--ring',
  '--chart-1',
  '--chart-2',
  '--chart-3',
  '--chart-4',
  '--chart-5'
] as const

export type GenerativeWidgetThemeSnapshot = {
  colorScheme: 'light' | 'dark'
  tokens: Record<string, string>
}

const SAFE_CSS_VALUE_RE = /^[a-zA-Z0-9#%(),.\s/-]+$/

function sanitizeCssTokenValue(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 96 || !SAFE_CSS_VALUE_RE.test(trimmed)) {
    return null
  }
  return trimmed
}

/** Reads live computed Nebula Aura CSS custom properties from `document.documentElement`. */
export function captureNebulaAuraThemeSnapshot(root?: HTMLElement | null): GenerativeWidgetThemeSnapshot {
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : null)
  const tokens: Record<string, string> = {}
  let colorScheme: 'light' | 'dark' = 'light'
  if (!el || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return { colorScheme, tokens }
  }
  const isDark = el.classList.contains('dark')
  colorScheme = isDark ? 'dark' : 'light'
  const styles = window.getComputedStyle(el)
  for (const name of GENERATIVE_WIDGET_THEME_TOKENS) {
    const val = sanitizeCssTokenValue(styles.getPropertyValue(name))
    if (val) {
      tokens[name] = val
    }
  }
  return { colorScheme, tokens }
}

/** Formats a safe `:root` CSS block mirroring Nebula Aura semantic tokens for the sandboxed iframe. */
export function buildWidgetThemeCss(snapshot: GenerativeWidgetThemeSnapshot): string {
  const lines: string[] = [`:root { color-scheme: ${snapshot.colorScheme};`]
  for (const name of GENERATIVE_WIDGET_THEME_TOKENS) {
    const value = snapshot.tokens[name]
    if (value) {
      lines.push(`  ${name}: ${value};`)
    }
  }
  lines.push('}')
  lines.push(
    'html, body { margin: 0; padding: 0; background: var(--card, transparent); color: var(--card-foreground, inherit); font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 13px; line-height: 1.5; }'
  )
  lines.push(
    'svg { max-width: 100%; height: auto; display: block; } table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid var(--border, currentColor); padding: 6px 8px; text-align: left; }'
  )
  return lines.join('\n')
}
