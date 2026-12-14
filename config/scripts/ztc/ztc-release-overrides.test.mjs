import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const overridesPath = resolve(import.meta.dirname, '../../ztc-release-overrides.cjs')
const builderConfigPath = resolve(import.meta.dirname, '../../electron-builder.config.cjs')
const packageJsonPath = resolve(import.meta.dirname, '../../../package.json')

function loadReleaseConfig(envOverrides) {
  const saved = new Map()
  for (const [key, value] of Object.entries(envOverrides)) {
    saved.set(key, process.env[key])
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  delete require.cache[overridesPath]
  delete require.cache[builderConfigPath]
  try {
    return require(builderConfigPath)
  } finally {
    for (const [key, value] of saved.entries()) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
    delete require.cache[overridesPath]
    delete require.cache[builderConfigPath]
  }
}

describe('Pelago Windows release packaging overrides', () => {
  afterEach(() => {
    delete require.cache[overridesPath]
    delete require.cache[builderConfigPath]
  })

  it('registers pelago:// + orca:// protocols while preserving in-place upgrade identity and CLI shims', () => {
    const cfg = loadReleaseConfig({
      ZTC_ORCA_RELEASE: '1',
      ZTC_BUILD_VERSION: '0.2.0',
      ORCA_WINDOWS_ARM64_BUILD: undefined
    })

    expect(cfg.appId).toBe('com.stablyai.orca')
    expect(cfg.win?.executableName).toBe('Orca')
    expect(cfg.extraMetadata?.productName).toBeUndefined()
    expect(cfg.extraMetadata?.version).toBe('0.2.0')
    expect(cfg.protocols).toEqual([{ name: 'Pelago', schemes: ['pelago', 'orca'] }])
    expect(cfg.nsis?.shortcutName).toBe('Pelago')
    expect(cfg.nsis?.uninstallDisplayName).toBe('Pelago')
    expect(cfg.nsis?.artifactName).toBe('Pelago-${version}-windows-setup.${ext}')
    expect(cfg.win?.verifyUpdateCodeSignature).toBe(false)
    expect(cfg.win?.signtoolOptions?.publisherName).toBeUndefined()

    const winResources = cfg.win?.extraResources ?? []
    expect(winResources).toEqual(
      expect.arrayContaining([
        { from: 'resources/win32/bin/orca.cmd', to: 'bin/orca.cmd' },
        { from: 'resources/win32/bin/orca.cmd', to: 'bin/pelago.cmd' },
        { from: 'native/windows-cli-launcher/.build/orca.exe', to: 'bin/orca.exe' },
        { from: 'native/windows-cli-launcher/.build/orca.exe', to: 'bin/pelago.exe' }
      ])
    )
  })

  it('exposes both pelago and orca CLI bins in package.json', () => {
    const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
    expect(pkg.bin?.orca).toBe('./out/cli/index.js')
    expect(pkg.bin?.pelago).toBe('./out/cli/index.js')
  })
})
