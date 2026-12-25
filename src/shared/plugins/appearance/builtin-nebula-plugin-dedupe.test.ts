import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TERMINAL_THEME_DARK,
  DEFAULT_TERMINAL_THEME_LIGHT
} from '../../terminal-themes/terminal-theme-defaults'
import {
  isRedundantBuiltInNebulaPluginTheme,
  NEBULA_AURA_PLUGIN_KEY,
  resolveCanonicalBuiltInNebulaSelection
} from './builtin-nebula-plugin-dedupe'

describe('builtin-nebula-plugin-dedupe', () => {
  it('matches redundant Nebula Aura Light & Violet plugin IDs with both / and : separators', () => {
    const lightIds = [
      `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-light`,
      `plugin:${NEBULA_AURA_PLUGIN_KEY}:nebula-aura-light`,
      `${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-light`,
      `${NEBULA_AURA_PLUGIN_KEY}:nebula-aura-light`
    ]
    for (const id of lightIds) {
      expect(isRedundantBuiltInNebulaPluginTheme(id)).toBe(true)
      expect(isRedundantBuiltInNebulaPluginTheme(id, NEBULA_AURA_PLUGIN_KEY)).toBe(true)
      expect(resolveCanonicalBuiltInNebulaSelection(id)).toEqual({
        kind: 'light',
        base: 'light',
        terminalThemeName: DEFAULT_TERMINAL_THEME_LIGHT
      })
    }

    const violetIds = [
      `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-violet`,
      `plugin:${NEBULA_AURA_PLUGIN_KEY}:nebula-aura-violet`,
      `${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-violet`,
      `${NEBULA_AURA_PLUGIN_KEY}:nebula-aura-violet`
    ]
    for (const id of violetIds) {
      expect(isRedundantBuiltInNebulaPluginTheme(id)).toBe(true)
      expect(isRedundantBuiltInNebulaPluginTheme(id, NEBULA_AURA_PLUGIN_KEY)).toBe(true)
      expect(resolveCanonicalBuiltInNebulaSelection(id)).toEqual({
        kind: 'violet',
        base: 'dark',
        terminalThemeName: DEFAULT_TERMINAL_THEME_DARK
      })
    }
  })

  it('matches bare slugs only when pluginKey identifies stablyai.orca-nebula-aura-theme', () => {
    expect(isRedundantBuiltInNebulaPluginTheme('nebula-aura-light', NEBULA_AURA_PLUGIN_KEY)).toBe(
      true
    )
    expect(isRedundantBuiltInNebulaPluginTheme('nebula-aura-violet', NEBULA_AURA_PLUGIN_KEY)).toBe(
      true
    )
    expect(isRedundantBuiltInNebulaPluginTheme('nebula-aura-light')).toBe(false)
    expect(isRedundantBuiltInNebulaPluginTheme('nebula-aura-light', 'other.theme-pack')).toBe(false)
  })

  it('keeps Nebula Aura Dark, Midnight, and third-party plugin themes visible', () => {
    const kept = [
      `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-dark`,
      `plugin:${NEBULA_AURA_PLUGIN_KEY}:nebula-aura-dark`,
      `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-midnight`,
      `plugin:${NEBULA_AURA_PLUGIN_KEY}:nebula-aura-midnight`,
      'plugin:other.pack/nebula-aura-light',
      'plugin:other.pack/nebula-aura-violet',
      'plugin:catppuccin.theme/mocha',
      '',
      null,
      undefined
    ]
    for (const candidate of kept) {
      expect(isRedundantBuiltInNebulaPluginTheme(candidate)).toBe(false)
      expect(isRedundantBuiltInNebulaPluginTheme(candidate, NEBULA_AURA_PLUGIN_KEY)).toBe(false)
      expect(resolveCanonicalBuiltInNebulaSelection(candidate)).toBeNull()
    }
  })
})
