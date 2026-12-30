import { describe, expect, it } from 'vitest'
import { contrastRatio, hexToRgb } from '../../../../../shared/color/rgba-contrast'
import { getMermaidConfig, type MermaidThemeColors } from './mermaid-config'
import { lightMermaidThemeVariables } from './mermaid-theme-colors'

const VIOLET: MermaidThemeColors = {
  background: '#15131f',
  foreground: '#f3f1fb',
  primary: '#67cfe9',
  secondary: '#e8dc78',
  tertiary: '#6ee7a8',
  border: '#a78bfa'
}
const LIGHT: MermaidThemeColors = {
  background: '#ffffff',
  foreground: '#1d1a2b',
  primary: '#4a6fa5',
  secondary: '#9a8a2e',
  tertiary: '#3d9a6e',
  border: '#6b5bd4'
}

describe.each([
  ['dark', VIOLET, getMermaidConfig(true, VIOLET).themeVariables ?? {}],
  ['light', LIGHT, lightMermaidThemeVariables(LIGHT)]
])('pie chart in the %s theme', (_name, colors, variables) => {
  const slices = Array.from({ length: 12 }, (_, index) => String(variables[`pie${index + 1}`]))

  it('keeps the percentage readable on every slice', () => {
    for (const slice of slices) {
      expect(
        contrastRatio(hexToRgb(slice), hexToRgb(String(variables.pieSectionTextColor)))
      ).toBeGreaterThanOrEqual(4.5)
    }
    expect(variables.pieOpacity).toBe('1')
  })

  it('keeps title and legend readable on the page', () => {
    for (const key of ['pieTitleTextColor', 'pieLegendTextColor']) {
      expect(
        contrastRatio(hexToRgb(String(variables[key])), hexToRgb(colors.background))
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('gives twelve slices twelve colours', () => {
    expect(new Set(slices).size).toBe(12)
    const rgb = slices.map(hexToRgb)
    for (let i = 0; i < 6; i += 1) {
      for (let j = i + 1; j < 6; j += 1) {
        const apart = Math.hypot(...[0, 1, 2].map((k) => rgb[i]![k]! - rgb[j]![k]!))
        expect(apart, `${slices[i]} ${slices[j]}`).toBeGreaterThan(20)
      }
    }
  })
})
