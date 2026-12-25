import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getUnavailableKeybindingActionIds } from './keybinding-feature-gates'
import { resolveWindowShortcutAction } from '../../shared/keybindings/window-shortcut-policy'
import { getUserKeybindingsPath, resolveUserHomePath } from './keybinding-file'
import { KeybindingService } from './keybinding-service'

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true })
  }
})

describe('KeybindingService dispatch overrides', () => {
  it('keeps a switched-off dashboard chord stored but stops it claiming the key', () => {
    const homePath = mkdtempSync(join(tmpdir(), 'orca-keybindings-'))
    homes.push(homePath)
    let dashboardEnabled = true
    const service = new KeybindingService({
      homePath,
      platform: 'darwin',
      getUnavailableActionIds: () =>
        getUnavailableKeybindingActionIds({ experimentalAgentDashboardPopout: dashboardEnabled })
    })
    service.setActionBindings('dashboard.toggle', ['Mod+Alt+Shift+J'])
    const chord = { type: 'keyDown', key: 'j', code: 'KeyJ', meta: true, alt: true, shift: true }

    expect(resolveWindowShortcutAction(chord, 'darwin', service.getOverrides())).toEqual({
      type: 'toggleAgentDashboard'
    })

    dashboardEnabled = false
    expect(resolveWindowShortcutAction(chord, 'darwin', service.getOverrides())).toBeNull()
    expect(service.getSnapshot().overrides['dashboard.toggle']).toEqual(['Mod+Alt+Shift+J'])

    dashboardEnabled = true
    expect(resolveWindowShortcutAction(chord, 'darwin', service.getOverrides())).toEqual({
      type: 'toggleAgentDashboard'
    })
  })

  it('[R1-38] ignores legacySearchDefaults for clean Windows installs so Ctrl+K stays bound to worktree.palette', () => {
    const homePath = mkdtempSync(join(tmpdir(), 'orca-keybindings-clean-'))
    homes.push(homePath)
    const service = new KeybindingService({
      homePath,
      platform: 'win32',
      legacySearchDefaults: true
    })
    const ctrlK = { type: 'keyDown', key: 'k', code: 'KeyK', control: true }
    expect(resolveWindowShortcutAction(ctrlK, 'win32', service.getOverrides())).toEqual({
      type: 'toggleWorktreePalette'
    })
  })
})

describe('[E-05] resolveUserHomePath', () => {
  it('respects isolated USERPROFILE or Windows HOME instead of leaking the real host profile', () => {
    expect(
      resolveUserHomePath(
        'C:\\Users\\ADMIN',
        { USERPROFILE: 'D:\\isolated\\profile', HOME: 'D:\\isolated\\profile' },
        'win32'
      )
    ).toBe('D:\\isolated\\profile')

    expect(
      resolveUserHomePath(
        'C:\\Users\\ADMIN',
        { USERPROFILE: 'C:\\Users\\ADMIN', HOME: 'D:\\isolated\\home-only' },
        'win32'
      )
    ).toBe('D:\\isolated\\home-only')

    // Ignores MSYS/Git Bash POSIX-style HOME on Windows when USERPROFILE is the real profile.
    expect(
      resolveUserHomePath(
        'C:\\Users\\ADMIN',
        { USERPROFILE: 'C:\\Users\\ADMIN', HOME: '/c/Users/ADMIN' },
        'win32'
      )
    ).toBe('C:\\Users\\ADMIN')

    expect(
      resolveUserHomePath('/home/realuser', { HOME: '/tmp/isolated-home' }, 'linux')
    ).toBe('/tmp/isolated-home')

    expect(
      getUserKeybindingsPath(
        resolveUserHomePath('C:\\Users\\ADMIN', { USERPROFILE: 'D:\\isolated\\qa' }, 'win32')
      )
    ).toBe(join('D:\\isolated\\qa', '.orca', 'keybindings.json'))
  })
})
