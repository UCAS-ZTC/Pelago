import { describe, expect, it, vi } from 'vitest'

const mockHasCustomAppIcon = vi.fn(() => false)
const mockGetCustomAppIconPath = vi.fn(() => '/mock/userData/custom-app-icon.png')
const mockDockSetIcon = vi.fn()

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: vi.fn(() => '/Applications/Pelago.app/Contents/MacOS/Pelago'),
    dock: {
      setIcon: (...args: unknown[]) => mockDockSetIcon(...args)
    }
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => [])
  },
  nativeImage: {
    createFromPath: vi.fn((p: string) => ({ isEmpty: () => false, path: p })),
    createEmpty: vi.fn(() => ({ isEmpty: () => true }))
  }
}))

vi.mock('./custom-app-icon', () => ({
  hasCustomAppIcon: () => mockHasCustomAppIcon(),
  getCustomAppIconPath: () => mockGetCustomAppIconPath(),
  getCustomAppIconRevision: () => 1
}))

vi.mock('./platform-app-icon-shape', () => ({
  fitAppIconToPlatformShape: (img: unknown) => img
}))

import { getAppIconPath, persistMacDockIcon } from './app-icon'

describe('main app-icon legacy whale normalization', () => {
  it('maps legacy watercolor and blue stored values to the Pelago Classic icon path', () => {
    const classicPath = getAppIconPath('classic')
    expect(getAppIconPath('watercolor')).toBe(classicPath)
    expect(getAppIconPath('blue')).toBe(classicPath)
    expect(classicPath).not.toContain('orca-watercolor')
    expect(classicPath).not.toContain('orca-blue')
  })

  it('preserves custom icon when imported file exists and falls back to classic otherwise', () => {
    const classicPath = getAppIconPath('classic')
    mockHasCustomAppIcon.mockReturnValue(false)
    expect(getAppIconPath('custom')).toBe(classicPath)

    mockHasCustomAppIcon.mockReturnValue(true)
    expect(getAppIconPath('custom')).toBe('/mock/userData/custom-app-icon.png')
  })

  it('clears macOS custom Finder metadata for legacy watercolor/blue values instead of setting whale icons', async () => {
    mockDockSetIcon.mockClear()
    const calls: { file: string; args: string[] }[] = []
    const execFile = vi.fn(
      (
        file: string,
        args: string[],
        optionsOrCb: unknown,
        maybeCb?: (error: Error | null) => void
      ) => {
        calls.push({ file, args })
        const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb
        cb?.(null)
      }
    )

    persistMacDockIcon('watercolor', {
      platform: 'darwin',
      isDevApp: false,
      appBundlePath: '/Applications/Pelago.app',
      execFile: execFile as never
    })

    await vi.waitFor(() => expect(mockDockSetIcon).toHaveBeenCalledTimes(1))
    expect(calls.some((call) => call.file === '/usr/bin/osascript')).toBe(true)
    expect(
      calls.some(
        (call) => call.file === '/usr/bin/osascript' && call.args.join(' ').includes('missing value')
      )
    ).toBe(true)
    expect(calls.some((call) => call.args.join(' ').includes('orca-watercolor'))).toBe(false)
  })
})
