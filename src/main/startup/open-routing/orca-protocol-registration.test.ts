import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  REGISTERED_PROTOCOL_SCHEMES,
  registerOrcaProtocolClient
} from './orca-protocol-registration'

describe('registerOrcaProtocolClient', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not register on non-Windows, unpackaged, or non-desktop launches', () => {
    const app = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn(() => false),
      setAsDefaultProtocolClient: vi.fn(() => true)
    }

    expect(registerOrcaProtocolClient(app, { platform: 'darwin', desktopLaunch: true })).toBe(false)
    expect(registerOrcaProtocolClient(app, { platform: 'win32', desktopLaunch: false })).toBe(false)
    expect(
      registerOrcaProtocolClient(
        { ...app, isPackaged: false },
        { platform: 'win32', desktopLaunch: true }
      )
    ).toBe(false)
    expect(app.isDefaultProtocolClient).not.toHaveBeenCalled()
    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })

  it('registers both pelago:// and orca:// without short-circuiting on packaged Windows desktop launches', () => {
    const registered: string[] = []
    const app = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn(() => false),
      setAsDefaultProtocolClient: vi.fn((scheme: string) => {
        registered.push(scheme)
        return true
      })
    }

    expect(registerOrcaProtocolClient(app, { platform: 'win32', desktopLaunch: true })).toBe(true)
    expect(registered).toEqual([...REGISTERED_PROTOCOL_SCHEMES])
  })

  it('registers only missing schemes and returns false when both are already registered', () => {
    const alreadyOrcaOnly = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn((scheme: string) => scheme === 'orca'),
      setAsDefaultProtocolClient: vi.fn(() => true)
    }
    expect(
      registerOrcaProtocolClient(alreadyOrcaOnly, { platform: 'win32', desktopLaunch: true })
    ).toBe(true)
    expect(alreadyOrcaOnly.setAsDefaultProtocolClient).toHaveBeenCalledTimes(1)
    expect(alreadyOrcaOnly.setAsDefaultProtocolClient).toHaveBeenCalledWith('pelago')

    const alreadyBoth = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn(() => true),
      setAsDefaultProtocolClient: vi.fn(() => true)
    }
    expect(
      registerOrcaProtocolClient(alreadyBoth, { platform: 'win32', desktopLaunch: true })
    ).toBe(false)
    expect(alreadyBoth.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })

  it('continues registering the remaining scheme and never throws if one scheme fails', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn(() => false),
      setAsDefaultProtocolClient: vi.fn((scheme: string) => {
        if (scheme === 'pelago') {
          throw new Error('registry access denied')
        }
        return true
      })
    }

    expect(registerOrcaProtocolClient(app, { platform: 'win32', desktopLaunch: true })).toBe(true)
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith('pelago')
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith('orca')
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })
})
