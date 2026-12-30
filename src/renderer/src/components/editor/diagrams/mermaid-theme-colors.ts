import { hexToRgb, readableOn, rgbaToHex } from '../../../../../shared/color/rgba-contrast'
import { READABLE_CONTRAST } from '../../../../../shared/document-preview/mermaid-flowchart-contrast'
import type { MermaidThemeColors } from './mermaid-config'
import { pieThemeVariables } from './mermaid-pie-colors'

export function readDocumentThemeSignature(): string {
  if (typeof document === 'undefined') {
    return ''
  }
  const root = document.documentElement
  return [
    root.className,
    root.getAttribute('data-pelago-theme') ?? '',
    root.getAttribute('data-plugin-theme') ?? '',
    root.getAttribute('style') ?? ''
  ].join('|')
}

export function lightMermaidThemeVariables(
  colors: MermaidThemeColors
): Record<string, string | boolean> {
  // Lighten saturated chart tokens toward white until dark theme foreground clears WCAG AA.
  const surface = (fill: string): string =>
    rgbaToHex(readableOn(hexToRgb(fill), [hexToRgb(colors.foreground)], false, READABLE_CONTRAST))
  return {
    darkMode: false,
    background: colors.background,
    primaryColor: surface(colors.primary),
    secondaryColor: surface(colors.secondary),
    tertiaryColor: surface(colors.tertiary),
    mainBkg: surface(colors.primary),
    secondBkg: surface(colors.secondary),
    clusterBkg: colors.background,
    labelBackground: colors.background,
    primaryTextColor: colors.foreground,
    secondaryTextColor: colors.foreground,
    tertiaryTextColor: colors.foreground,
    primaryBorderColor: colors.border,
    secondaryBorderColor: colors.border,
    tertiaryBorderColor: colors.border,
    lineColor: colors.foreground,
    textColor: colors.foreground,
    edgeLabelBackground: colors.background,
    altSectionBkgColor: colors.background,
    excludeBkgColor: colors.background,
    doneTaskBkgColor: colors.background,
    doneTaskBorderColor: colors.border,
    taskTextClickableColor: colors.foreground,
    activeTaskBkgColor: surface(colors.secondary),
    ...pieThemeVariables(colors, false)
  }
}

export function readMermaidThemeColors(): MermaidThemeColors | undefined {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d')
  if (!context) {
    return undefined
  }
  const styles = getComputedStyle(document.documentElement)
  const readColor = (token: string, fallbackToken?: string): string => {
    // Mermaid needs hex colors; chart tokens can resolve to oklch().
    const raw =
      styles.getPropertyValue(token).trim() ||
      (fallbackToken ? styles.getPropertyValue(fallbackToken).trim() : '')
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = raw
    context.fillRect(0, 0, 1, 1)
    const pixel = context.getImageData(0, 0, 1, 1).data
    return `#${Array.from(pixel.slice(0, 3), (channel) => channel.toString(16).padStart(2, '0')).join('')}`
  }
  return {
    background: readColor('--editor-surface', '--background'),
    foreground: readColor('--foreground'),
    primary: readColor('--chart-5'),
    secondary: readColor('--chart-4'),
    tertiary: readColor('--chart-3'),
    border: readColor('--chart-1')
  }
}
