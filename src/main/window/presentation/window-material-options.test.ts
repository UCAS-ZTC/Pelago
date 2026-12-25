import { describe, expect, it } from 'vitest'
import {
  CLASSIC_DARK_BACKGROUND,
  CLASSIC_LIGHT_BACKGROUND,
  NEBULA_AURA_DARK_BACKGROUND,
  NEBULA_AURA_LIGHT_BACKGROUND,
  resolveInitialWindowBackgroundColor
} from './window-material-options'

describe('resolveInitialWindowBackgroundColor', () => {
  it('returns Nebula Aura surfaces by default and when appearanceBuiltInPalette is nebula-aura', () => {
    expect(resolveInitialWindowBackgroundColor('dark', false)).toBe(NEBULA_AURA_DARK_BACKGROUND)
    expect(resolveInitialWindowBackgroundColor('light', true)).toBe(NEBULA_AURA_LIGHT_BACKGROUND)
    expect(resolveInitialWindowBackgroundColor('system', true, 'nebula-aura')).toBe('#171320')
    expect(resolveInitialWindowBackgroundColor('system', false, 'nebula-aura')).toBe('#f2f1f8')
  })

  it('returns Classic monochrome surfaces when appearanceBuiltInPalette is classic', () => {
    expect(resolveInitialWindowBackgroundColor('dark', false, 'classic')).toBe(
      CLASSIC_DARK_BACKGROUND
    )
    expect(resolveInitialWindowBackgroundColor('light', true, 'classic')).toBe(
      CLASSIC_LIGHT_BACKGROUND
    )
    expect(resolveInitialWindowBackgroundColor('system', true, 'classic')).toBe('#0a0a0a')
    expect(resolveInitialWindowBackgroundColor('system', false, 'classic')).toBe('#ffffff')
  })
})
