import {
  hexToRgb,
  mix,
  readableOn,
  rgbaToHex,
  type Rgba
} from '../../../../../shared/color/rgba-contrast'
import { READABLE_CONTRAST } from '../../../../../shared/document-preview/mermaid-flowchart-contrast'
import type { MermaidThemeColors } from './mermaid-config'

/**
 * Mermaid derives up to 12 slice fills from the seeds and never checks them against the label drawn
 * on top, so pastel chart tokens hide the percentages. Every slice is pinned to a readable tone.
 */
export function pieThemeVariables(
  colors: MermaidThemeColors,
  isDark: boolean
): Record<string, string> {
  const foreground = hexToRgb(colors.foreground)
  const [a, b, c, d] = [colors.primary, colors.secondary, colors.tertiary, colors.border].map(
    hexToRgb
  ) as [Rgba, Rgba, Rgba, Rgba]
  const background = hexToRgb(colors.background)
  const half = (first: Rgba, second: Rgba): Rgba => mix(first, second, 50)
  const readable = (color: Rgba): Rgba => readableOn(color, [foreground], isDark, READABLE_CONTRAST)
  // Towards the page contrast only grows; it keeps tokens apart that turn alike once readable.
  const deep = (color: Rgba): Rgba => mix(readable(color), background, 60)
  const slices = [
    ...[a, b, d].map(readable),
    deep(c),
    ...[half(b, d), half(a, d), half(c, b), half(a, c)].map(readable),
    ...[b, d, a, half(b, d)].map(deep)
  ]
  return {
    ...Object.fromEntries(slices.map((slice, index) => [`pie${index + 1}`, rgbaToHex(slice)])),
    pieTitleTextColor: colors.foreground,
    pieSectionTextColor: colors.foreground,
    pieLegendTextColor: colors.foreground,
    // The line between slices, so neighbours stay apart without relying on their colour.
    pieStrokeColor: colors.background,
    pieOuterStrokeColor: colors.border,
    // The default 0.7 would blend the checked fills with whatever is behind them.
    pieOpacity: '1'
  }
}
