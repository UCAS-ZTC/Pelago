import { describe, expect, it, vi } from 'vitest'
import type { runProcess } from '@orca/process-host'
import { PELAGO_WINDOWS_METHODS } from '../runtime/rpc/methods/pelago-windows-methods'
import {
  buildExplorerContextMenuCommand,
  getWindowsExplorerContextMenuStatus,
  PELAGO_EXPLORER_BACKGROUND_KEY,
  PELAGO_EXPLORER_DIRECTORY_KEY,
  resolveExplorerContextMenuLabel,
  setWindowsExplorerContextMenuEnabled
} from './windows-explorer-context-menu'

type FakeRegistry = Map<string, string>

function createFakeRegRunner(store: FakeRegistry): typeof runProcess {
  return vi.fn(async (spec) => {
    const args = spec.args ?? []
    const verb = args[0]
    const keyPath = args[1] ?? ''
    if (verb === 'query') {
      const val = store.get(`${keyPath}::(Default)`)
      if (val !== undefined) {
        return {
          code: 0,
          stdout: `\r\n${keyPath}\r\n    (Default)    REG_SZ    ${val}\r\n`,
          stderr: '',
          signal: null,
          timedOut: false
        }
      }
      return {
        code: 1,
        stdout: '',
        stderr: 'ERROR: The system was unable to find the specified registry key or value.',
        signal: null,
        timedOut: false
      }
    }
    if (verb === 'add') {
      const valueNameIdx = args.indexOf('/v')
      const valueName = valueNameIdx !== -1 ? args[valueNameIdx + 1]! : '(Default)'
      const dataIdx = args.indexOf('/d')
      const data = dataIdx !== -1 ? args[dataIdx + 1]! : ''
      store.set(`${keyPath}::${valueName}`, data)
      return { code: 0, stdout: 'The operation completed successfully.', stderr: '', signal: null, timedOut: false }
    }
    if (verb === 'delete') {
      const prefix = `${keyPath}`
      let removed = false
      for (const existing of store.keys()) {
        if (existing.startsWith(`${prefix}::`) || existing.startsWith(`${prefix}\\`)) {
          store.delete(existing)
          removed = true
        }
      }
      return {
        code: removed ? 0 : 1,
        stdout: removed ? 'The operation completed successfully.' : '',
        stderr: removed ? '' : 'ERROR: The system was unable to find the specified registry key or value.',
        signal: null,
        timedOut: false
      }
    }
    return { code: 1, stdout: '', stderr: 'unknown verb', signal: null, timedOut: false }
  }) as unknown as typeof runProcess
}

describe('Windows Explorer "Open with Pelago" HKCU context menu manager (W0-09)', () => {
  it('formats localized labels and drive-root-safe commands using trailing \\.', () => {
    expect(resolveExplorerContextMenuLabel('en')).toBe('Open with Pelago')
    expect(resolveExplorerContextMenuLabel('zh-CN')).toBe('用 Pelago 打开')
    expect(resolveExplorerContextMenuLabel('zh')).toBe('用 Pelago 打开')
    expect(resolveExplorerContextMenuLabel('zh-Hant')).toBe('以 Pelago 開啟')
    expect(resolveExplorerContextMenuLabel('zh-TW')).toBe('以 Pelago 開啟')

    expect(
      buildExplorerContextMenuCommand('C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe', '%1')
    ).toBe('"C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe" "%1\\."')
    expect(
      buildExplorerContextMenuCommand('C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe', '%V')
    ).toBe('"C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe" "%V\\."')
  })

  it('writes strictly HKCU Directory and Directory\\Background keys with safe quoting and deletes them cleanly', async () => {
    const regStore: FakeRegistry = new Map()
    const runCommand = createFakeRegRunner(regStore)
    const exePath = 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe'
    const baseOpts = {
      platform: 'win32' as const,
      executablePath: exePath,
      runCommand,
      verifyExecutableExists: async () => true
    }

    const before = await getWindowsExplorerContextMenuStatus(baseOpts)
    expect(before).toEqual({
      supported: true,
      enabled: false,
      directoryMenuRegistered: false,
      backgroundMenuRegistered: false,
      executablePath: exePath
    })

    const enabled = await setWindowsExplorerContextMenuEnabled(true, {
      ...baseOpts,
      locale: 'zh-CN'
    })
    expect(enabled.enabled).toBe(true)
    expect(enabled.directoryMenuRegistered).toBe(true)
    expect(enabled.backgroundMenuRegistered).toBe(true)

    // Verify exact HKCU-only registry entries (zero HKLM, zero file associations).
    const allKeys = [...regStore.keys()]
    expect(allKeys.every((k) => k.startsWith('HKCU\\Software\\Classes\\Directory\\'))).toBe(true)
    expect(allKeys.some((k) => /HKLM|FileExts|OpenWithProgids/i.test(k))).toBe(false)

    expect(regStore.get(`${PELAGO_EXPLORER_DIRECTORY_KEY}::(Default)`)).toBe('用 Pelago 打开')
    expect(regStore.get(`${PELAGO_EXPLORER_DIRECTORY_KEY}::Icon`)).toBe(`${exePath},0`)
    expect(regStore.get(`${PELAGO_EXPLORER_DIRECTORY_KEY}\\command::(Default)`)).toBe(
      `"${exePath}" "%1\\."`
    )
    expect(regStore.get(`${PELAGO_EXPLORER_BACKGROUND_KEY}::(Default)`)).toBe('用 Pelago 打开')
    expect(regStore.get(`${PELAGO_EXPLORER_BACKGROUND_KEY}::Icon`)).toBe(`${exePath},0`)
    expect(regStore.get(`${PELAGO_EXPLORER_BACKGROUND_KEY}\\command::(Default)`)).toBe(
      `"${exePath}" "%V\\."`
    )

    const disabled = await setWindowsExplorerContextMenuEnabled(false, baseOpts)
    expect(disabled.enabled).toBe(false)
    expect(disabled.directoryMenuRegistered).toBe(false)
    expect(disabled.backgroundMenuRegistered).toBe(false)
    expect(regStore.size).toBe(0)
  })

  it('reports unsupported on non-Windows platforms and rejects plain node.exe executables', async () => {
    const macStatus = await getWindowsExplorerContextMenuStatus({ platform: 'darwin' })
    expect(macStatus).toEqual({
      supported: false,
      enabled: false,
      directoryMenuRegistered: false,
      backgroundMenuRegistered: false,
      executablePath: null,
      reason: 'non-windows'
    })
    await expect(
      setWindowsExplorerContextMenuEnabled(true, { platform: 'linux' })
    ).rejects.toThrow(/only available on Windows/i)

    const nodeHostStatus = await getWindowsExplorerContextMenuStatus({
      platform: 'win32',
      executablePath: 'C:\\Program Files\\nodejs\\node.exe',
      runCommand: createFakeRegRunner(new Map()),
      verifyExecutableExists: async () => true
    })
    expect(nodeHostStatus.supported).toBe(false)
    expect(nodeHostStatus.reason).toBe('unpackaged-or-missing-exe')
  })

  it('enforces desktop-owner caller gate on pelago.windows.explorerContextMenu RPC methods', async () => {
    const statusMethod = PELAGO_WINDOWS_METHODS.find(
      (m) => m.name === 'pelago.windows.explorerContextMenu.status'
    )!
    const setEnabledMethod = PELAGO_WINDOWS_METHODS.find(
      (m) => m.name === 'pelago.windows.explorerContextMenu.setEnabled'
    )!
    expect(statusMethod.permission).toBe('workspace')
    expect(setEnabledMethod.permission).toBe('host-admin')

    const nonOwnerContext = {
      caller: { kind: 'agent', agentSessionId: 'sess-1' },
      plugin: null,
      runtime: {}
    } as never

    await expect(statusMethod.handler({}, nonOwnerContext)).rejects.toThrow(/desktop owner/i)
    await expect(setEnabledMethod.handler({ enabled: true }, nonOwnerContext)).rejects.toThrow(
      /desktop owner/i
    )
  })
})
