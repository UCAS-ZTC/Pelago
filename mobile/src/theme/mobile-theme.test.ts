import { describe, expect, it } from 'vitest'
import { paletteForScheme, type MobilePalette } from './mobile-theme'

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '')
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = hexLuminance(foregroundHex)
  const l2 = hexLuminance(backgroundHex)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const SURFACE_KEYS = [
  'bgBase',
  'bgPanel',
  'bgRaised',
  'editorSurface',
  'sheetSurface',
  'sheetGroup',
  'groupedPage',
  'composerSurface',
  'chatCanvas',
  'chatPanel'
] as const satisfies readonly (keyof MobilePalette)[]

const INPUT_SURFACE_KEYS = [
  'bgBase',
  'bgPanel',
  'bgRaised',
  'sheetSurface',
  'sheetGroup',
  'composerSurface'
] as const satisfies readonly (keyof MobilePalette)[]

const STATUS_AND_SYNTAX_FOREGROUND_KEYS = [
  'statusRed',
  'statusGreen',
  'statusAmberText',
  'agentWorking',
  'agentDone',
  'agentQuestionText',
  'statusPurple',
  'gitDecorationAdded',
  'gitDecorationDeleted',
  'gitDecorationModified',
  'diffAddedSign',
  'diffDeletedSign',
  'diffFoldText',
  'syntaxComment',
  'syntaxKeyword',
  'syntaxString',
  'syntaxNumber',
  'syntaxType',
  'syntaxFunction',
  'syntaxVariable',
  'syntaxMeta',
  'syntaxTag',
  'skillToken'
] as const satisfies readonly (keyof MobilePalette)[]

describe('mobile Nebula Aura Light & Violet palettes', () => {
  const dark = paletteForScheme('dark')
  const light = paletteForScheme('light')

  it('keeps frozen palettes with identical key sets and Nebula Aura anchor colors', () => {
    expect(Object.isFrozen(dark)).toBe(true)
    expect(Object.isFrozen(light)).toBe(true)
    expect(Object.keys(dark).toSorted()).toEqual(Object.keys(light).toSorted())

    expect(dark.bgBase).toBe('#171320')
    expect(dark.bgPanel).toBe('#12101c')
    expect(dark.bgRaised).toBe('#241e35')
    expect(dark.borderSubtle).toBe('#3d3945')
    expect(dark.textPrimary).toBe('#e8e4f0')
    expect(dark.accentBlue).toBe('#e06baa')
    expect(dark.onAccent).toBe('#12101c')
    expect(dark.terminalBg).toBe('#171320')

    expect(light.bgBase).toBe('#f2f1f8')
    expect(light.bgPanel).toBe('#faf9fd')
    expect(light.bgRaised).toBe('#e7e5f0')
    expect(light.borderSubtle).toBe('#d7d6dd')
    expect(light.textPrimary).toBe('#2e2d3a')
    expect(light.accentBlue).toBe('#7c3f9e')
    expect(light.onAccent).toBe('#ffffff')
    expect(light.terminalBg).toBe('#f2f1f8')
  })

  it.each([
    ['dark', dark],
    ['light', light]
  ] as const)('meets WCAG AA contrast across %s palette text, borders, and accents', (_, palette) => {
    for (const surfaceKey of SURFACE_KEYS) {
      const surface = palette[surfaceKey]
      expect(contrastRatio(palette.textPrimary, surface), `textPrimary on ${surfaceKey}`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(palette.textSecondary, surface), `textSecondary on ${surfaceKey}`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(palette.textMuted, surface), `textMuted on ${surfaceKey}`).toBeGreaterThanOrEqual(4.5)
    }

    for (const surfaceKey of INPUT_SURFACE_KEYS) {
      expect(
        contrastRatio(palette.inputBorder, palette[surfaceKey]),
        `inputBorder on ${surfaceKey}`
      ).toBeGreaterThanOrEqual(3)
    }

    expect(contrastRatio(palette.onAccent, palette.accentBlue)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(palette.onCreateActionFill, palette.createActionFill)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(palette.onStatusRed, palette.statusRed)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(palette.onMergeGreen, palette.mergeGreen)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(palette.onAgentQuestion, palette.agentQuestion)).toBeGreaterThanOrEqual(4.5)

    // P2 #11: every status, git decoration, diff sign, and syntax token meets WCAG AA >= 4.5:1 on main surfaces.
    for (const key of STATUS_AND_SYNTAX_FOREGROUND_KEYS) {
      for (const surfaceKey of ['bgBase', 'bgPanel', 'bgRaised'] as const) {
        expect(
          contrastRatio(palette[key], palette[surfaceKey]),
          `${key} on ${surfaceKey}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('meets WCAG AA >= 4.5:1 for light diff signs on tinted diff backgrounds (P2 #11)', () => {
    expect(contrastRatio(light.diffDeletedSign, light.diffDeletedBg)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(light.diffAddedSign, light.diffAddedBg)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(light.diffFoldText, light.diffFoldBg)).toBeGreaterThanOrEqual(4.5)
  })
})
