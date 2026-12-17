import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

const mocks = vi.hoisted(() => ({
  syncClaudeCodeThemeConfigDirs: vi.fn(),
  replaceFile: vi.fn()
}))

vi.mock('./claude-code-theme-sync', () => ({
  syncClaudeCodeThemeConfigDirs: mocks.syncClaudeCodeThemeConfigDirs,
  replaceFile: mocks.replaceFile
}))

vi.mock('./claude-code-theme-ownership', () => ({
  withClaudeThemeFileLock: async (fn: () => Promise<void>) => fn()
}))

import { startClaudeCodeThemeSync } from './claude-code-theme-sync-schedule'

describe('startClaudeCodeThemeSync external-agent isolation gate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.syncClaudeCodeThemeConfigDirs.mockResolvedValue({
      replaced: ['/tmp/.claude/settings.json'],
      restorePending: false
    })
    mocks.replaceFile.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stops writing ~/.claude/settings.json on settings change, retries, and app focus once claude is disabled', async () => {
    let settings = {
      claudeCodeThemeSync: true,
      pelagoEnabledExternalAgents: ['claude'],
      theme: 'dark',
      terminalThemeDark: 'Ghostty Default Style Dark',
      terminalThemeLight: 'Builtin Tango Light',
      terminalUseSeparateLightTheme: true,
      terminalCustomThemes: [],
      terminalPluginPalettes: {},
      terminalColorOverrides: {},
      terminalColorOverridesLight: {}
    } as unknown as GlobalSettings

    const handlers: {
      onSettingsChanged: ((updates: Partial<GlobalSettings>) => void) | null
      onFocus: (() => void) | null
    } = { onSettingsChanged: null, onFocus: null }

    startClaudeCodeThemeSync({
      getSettings: () => settings,
      onSettingsChanged: (listener) => {
        handlers.onSettingsChanged = listener
      },
      systemPrefersDark: () => true,
      onSystemThemeChanged: () => {},
      onAppFocused: (listener) => {
        handlers.onFocus = listener
      },
      userDataPath: '/tmp/pelago-user-data'
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.syncClaudeCodeThemeConfigDirs).toHaveBeenCalledTimes(1)

    // Turn off Claude in pelagoEnabledExternalAgents -> must immediately stop syncing & cancel retries.
    settings = { ...settings, pelagoEnabledExternalAgents: [] }
    handlers.onSettingsChanged?.({ pelagoEnabledExternalAgents: [] })

    await vi.advanceTimersByTimeAsync(120_000)
    expect(mocks.syncClaudeCodeThemeConfigDirs).toHaveBeenCalledTimes(1)
    expect(mocks.replaceFile).not.toHaveBeenCalled()

    // App focus after >60s must also respect external agent gate and NOT write.
    handlers.onFocus?.()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(mocks.syncClaudeCodeThemeConfigDirs).toHaveBeenCalledTimes(1)

    // Re-enabling Claude resumes sync automatically.
    settings = { ...settings, pelagoEnabledExternalAgents: ['claude'] }
    handlers.onSettingsChanged?.({ pelagoEnabledExternalAgents: ['claude'] })
    await vi.advanceTimersByTimeAsync(500)
    expect(mocks.syncClaudeCodeThemeConfigDirs).toHaveBeenCalledTimes(2)
  })
})
