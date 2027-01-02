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
      getApplicationNameForProtocol: vi.fn(() => 'Pelago'),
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
      getApplicationNameForProtocol: vi.fn(() => 'Pelago'),
      isDefaultProtocolClient: vi.fn(() => false),
      setAsDefaultProtocolClient: vi.fn((scheme: string) => {
        registered.push(scheme)
        return true
      })
    }

    expect(registerOrcaProtocolClient(app, { platform: 'win32', desktopLaunch: true })).toBe(true)
    expect(registered).toEqual([...REGISTERED_PROTOCOL_SCHEMES])
  })

  it('leaves orca:// to an original Orca and takes it when nobody has it', () => {
    const registeredBeside = (owner: string) => {
      const registered: string[] = []
      registerOrcaProtocolClient(
        {
          isPackaged: true,
          isDefaultProtocolClient: () => false,
          getApplicationNameForProtocol: () => owner,
          setAsDefaultProtocolClient: (scheme: string) => {
            registered.push(scheme)
            return true
          }
        },
        { platform: 'win32', desktopLaunch: true }
      )
      return registered
    }
    expect(registeredBeside('Orca')).toEqual(['pelago'])
    expect(registeredBeside('Orca.exe')).toEqual(['pelago'])
    expect(registeredBeside('')).toEqual(['pelago', 'orca'])
    expect(registeredBeside('Pelago')).toEqual(['pelago', 'orca'])
  })

  it('registers only missing schemes and returns false when both are already registered', () => {
    const alreadyOrcaOnly = {
      isPackaged: true,
      getApplicationNameForProtocol: vi.fn(() => 'Pelago'),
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
      getApplicationNameForProtocol: vi.fn(() => 'Pelago'),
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
      getApplicationNameForProtocol: vi.fn(() => 'Pelago'),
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
