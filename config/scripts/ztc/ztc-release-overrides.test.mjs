import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const overridesPath = resolve(import.meta.dirname, '../../ztc-release-overrides.cjs')
const builderConfigPath = resolve(import.meta.dirname, '../../electron-builder.config.cjs')
const folderUsagePath = resolve(
  import.meta.dirname,
  '../desktop-distribution/macos/macos-folder-usage-descriptions.cjs'
)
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

function loadUpstreamConfig() {
  return loadReleaseConfig({
    ZTC_ORCA_RELEASE: undefined,
    ZTC_BUILD_VERSION: undefined,
    PELAGO_WIN_SIGN_PUBLISHER: undefined,
    PELAGO_MAC_APP_ID: undefined,
    PELAGO_RELEASE_TARGET: undefined,
    ORCA_WINDOWS_ARM64_BUILD: undefined
  })
}

function assertPelagoWindowsReleaseWorkflowContract(cfg, expectedVersion) {
  const expectedOwner = 'UCAS-ZTC'
  const expectedRepo = 'Pelago'
  expect(cfg.productName).toBe('Pelago')
  expect(cfg.compression).toBe('maximum')
  expect(cfg.appId).toBe('com.ucasztc.pelago')
  expect(cfg.win?.executableName).toBe('Pelago')
  expect(cfg.extraMetadata?.productName).toBeUndefined()
  expect(cfg.extraMetadata?.version).toBe(expectedVersion)
  expect(basename(cfg.nsis?.include || '')).toBe('pelago-installer.nsh')
  expect(cfg.nsis?.artifactName).toBe('Pelago-${version}-windows-setup.${ext}')
  expect(cfg.nsis?.shortcutName).toBe('Pelago')
  expect(cfg.nsis?.uninstallDisplayName).toBe('Pelago')
  expect(cfg.publish?.owner).toBe(expectedOwner)
  expect(cfg.publish?.repo).toBe(expectedRepo)
  expect(cfg.publish?.releaseType).toBe('draft')
  expect(cfg.win?.signtoolOptions?.publisherName).toBeUndefined()
  expect(cfg.win?.verifyUpdateCodeSignature).toBe(false)
}

describe('Pelago cross-platform release packaging overrides', () => {
  afterEach(() => {
    delete require.cache[overridesPath]
    delete require.cache[builderConfigPath]
    delete require.cache[folderUsagePath]
  })

  it('leaves upstream electron-builder config untouched when ZTC_ORCA_RELEASE is unset', () => {
    const upstream = loadUpstreamConfig()
    const { applyZtcElectronBuilderOverrides } = require(overridesPath)

    expect(applyZtcElectronBuilderOverrides(upstream, { env: {} })).toBe(upstream)
    expect(applyZtcElectronBuilderOverrides(upstream, { env: { ZTC_ORCA_RELEASE: '0' } })).toBe(
      upstream
    )

    expect(upstream.productName).toBe('Orca')
    expect(upstream.appId).toBe('com.stablyai.orca')
    expect(upstream.protocols).toEqual([{ name: 'Orca', schemes: ['orca'] }])
    expect(upstream.dmg?.artifactName).toBe('orca-macos-${arch}.${ext}')
    expect(upstream.appImage?.artifactName).toMatch(/^orca-linux(?:-arm64)?\.\$\{ext\}$/)
    expect(upstream.deb?.artifactName).toBe('orca-ide_${version}_${arch}.${ext}')
    expect(upstream.rpm?.artifactName).toBe('orca-ide-${version}.${arch}.${ext}')
    expect(basename(upstream.nsis?.include || '')).toBe('orca-installer-hooks.nsh')
    expect(upstream.publish?.owner).toBe('stablyai')
    expect(upstream.publish?.repo).toBe('orca')
    expect(upstream.mac?.extendInfo?.NSAppleEventsUsageDescription).toContain('Orca')
    expect(upstream.linux?.desktop?.entry?.Name).toBeUndefined()
  })

  it('registers pelago:// + orca:// protocols with the Windows identity of its own and both CLI shims', () => {
    const cfg = loadReleaseConfig({
      ZTC_ORCA_RELEASE: '1',
      ZTC_BUILD_VERSION: '0.2.0',
      ZTC_RELEASE_OWNER: undefined,
      ZTC_RELEASE_REPO: undefined,
      PELAGO_RELEASE_TARGET: 'win32',
      ORCA_WINDOWS_ARM64_BUILD: undefined,
      PELAGO_WIN_SIGN_PUBLISHER: undefined
    })

    expect(cfg.appId).toBe('com.ucasztc.pelago')
    expect(cfg.productName).toBe('Pelago')
    expect(cfg.win?.executableName).toBe('Pelago')
    expect(cfg.extraMetadata?.productName).toBeUndefined()
    expect(cfg.extraMetadata?.version).toBe('0.2.0')
    expect(cfg.protocols).toEqual([{ name: 'Pelago', schemes: ['pelago', 'orca'] }])
    expect(cfg.nsis?.shortcutName).toBe('Pelago')
    expect(cfg.nsis?.uninstallDisplayName).toBe('Pelago')
    expect(cfg.nsis?.include).toBe(resolve(import.meta.dirname, '../../nsis/pelago-installer.nsh'))
    expect(cfg.nsis?.artifactName).toBe('Pelago-${version}-windows-setup.${ext}')
    expect(cfg.compression).toBe('maximum')
    expect(cfg.publish?.releaseType).toBe('draft')
    expect(cfg.win?.verifyUpdateCodeSignature).toBe(false)
    expect(cfg.win?.signtoolOptions?.publisherName).toBeUndefined()

    const winResources = cfg.win?.extraResources ?? []
    expect(winResources).toEqual(
      expect.arrayContaining([
        { from: 'resources/win32/bin/orca.cmd', to: 'bin/orca.cmd' },
        { from: 'resources/win32/bin/pelago.cmd', to: 'bin/pelago.cmd' },
        { from: 'native/windows-cli-launcher/.build/orca.exe', to: 'bin/orca.exe' },
        { from: 'native/windows-cli-launcher/.build/orca.exe', to: 'bin/pelago.exe' }
      ])
    )
  })

  it('satisfies every Windows assertion from pelago-release-windows.yml:298-319 plus arm64 & opt-in signing', () => {
    const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
    const upstream = loadUpstreamConfig()
    const { applyZtcElectronBuilderOverrides } = require(overridesPath)

    const winCfg = applyZtcElectronBuilderOverrides(upstream, {
      env: { ZTC_ORCA_RELEASE: '1', ZTC_BUILD_VERSION: pkg.version },
      argv: ['node', 'electron-builder', '--win'],
      platform: 'win32'
    })
    assertPelagoWindowsReleaseWorkflowContract(winCfg, pkg.version)

    if (process.platform === 'win32') {
      const liveWinCfg = loadReleaseConfig({
        ZTC_ORCA_RELEASE: '1',
        ZTC_BUILD_VERSION: pkg.version,
        ZTC_RELEASE_OWNER: undefined,
        ZTC_RELEASE_REPO: undefined,
        PELAGO_RELEASE_TARGET: undefined,
        ORCA_WINDOWS_ARM64_BUILD: undefined,
        PELAGO_WIN_SIGN_PUBLISHER: undefined
      })
      assertPelagoWindowsReleaseWorkflowContract(liveWinCfg, pkg.version)
    }

    const arm64WinCfg = applyZtcElectronBuilderOverrides(upstream, {
      env: {
        ZTC_ORCA_RELEASE: '1',
        ZTC_BUILD_VERSION: pkg.version,
        ORCA_WINDOWS_ARM64_BUILD: '1'
      },
      argv: ['node', 'electron-builder', '--win'],
      platform: 'win32'
    })
    expect(arm64WinCfg.nsis?.artifactName).toBe('Pelago-${version}-windows-setup-arm64.${ext}')

    // Opt-in code signing slot via PELAGO_WIN_SIGN_PUBLISHER keeps the identity intact.
    const signedWinCfg = applyZtcElectronBuilderOverrides(upstream, {
      env: {
        ZTC_ORCA_RELEASE: '1',
        ZTC_BUILD_VERSION: pkg.version,
        PELAGO_WIN_SIGN_PUBLISHER: 'Pelago Contributors'
      },
      argv: ['node', 'electron-builder', '--win'],
      platform: 'win32'
    })
    expect(signedWinCfg.appId).toBe('com.ucasztc.pelago')
    expect(signedWinCfg.win?.executableName).toBe('Pelago')
    expect(signedWinCfg.extraMetadata?.productName).toBeUndefined()
    expect(basename(signedWinCfg.nsis?.include || '')).toBe('pelago-installer.nsh')
    expect(signedWinCfg.win?.signtoolOptions?.publisherName).toBe('Pelago Contributors')
    expect(signedWinCfg.win?.verifyUpdateCodeSignature).toBe(true)

    // Whitespace-only signing publisher stays unsigned.
    const blankPublisherCfg = applyZtcElectronBuilderOverrides(upstream, {
      env: {
        ZTC_ORCA_RELEASE: '1',
        ZTC_BUILD_VERSION: pkg.version,
        PELAGO_WIN_SIGN_PUBLISHER: '   '
      },
      argv: ['node', 'electron-builder', '--win'],
      platform: 'win32'
    })
    expect(blankPublisherCfg.win?.signtoolOptions?.publisherName).toBeUndefined()
    expect(blankPublisherCfg.win?.verifyUpdateCodeSignature).toBe(false)
  })

  it('aligns macOS branding, bundleId, DMG/ZIP artifacts, and permission usage descriptions under ZTC_ORCA_RELEASE=1', () => {
    const upstream = loadUpstreamConfig()
    const { applyZtcElectronBuilderOverrides, PELAGO_MAC_APP_ID } = require(overridesPath)

    const macViaFlag = applyZtcElectronBuilderOverrides(upstream, {
      env: { ZTC_ORCA_RELEASE: '1', ZTC_BUILD_VERSION: '0.2.0' },
      argv: ['node', 'electron-builder', '--mac'],
      platform: 'linux'
    })
    const macViaHost = applyZtcElectronBuilderOverrides(upstream, {
      env: { ZTC_ORCA_RELEASE: '1', ZTC_BUILD_VERSION: '0.2.0' },
      argv: ['node', 'electron-builder'],
      platform: 'darwin'
    })

    for (const cfg of [macViaFlag, macViaHost]) {
      expect(cfg.productName).toBe('Pelago')
      expect(cfg.appId).toBe(PELAGO_MAC_APP_ID)
      expect(cfg.mac?.appId).toBe('com.pelago.app')
      expect(cfg.copyright).toBe('Copyright © 2026 Pelago Contributors')
      expect(cfg.protocols).toEqual([{ name: 'Pelago', schemes: ['pelago', 'orca'] }])
      expect(cfg.dmg?.artifactName).toBe('Pelago-${version}-${arch}.${ext}')
      expect(cfg.dmg?.title).toBe('Pelago ${version}')
      expect(cfg.mac?.artifactName).toBe('Pelago-${version}-${arch}.${ext}')

      const extendInfo = cfg.mac?.extendInfo ?? {}
      expect(extendInfo.NSCameraUsageDescription).toContain('Pelago')
      expect(extendInfo.NSMicrophoneUsageDescription).toContain('Pelago')
      expect(extendInfo.NSAppleEventsUsageDescription).toContain('Pelago')
      expect(extendInfo.NSLocalNetworkUsageDescription).toContain('Pelago')
      expect(extendInfo.NSDesktopFolderUsageDescription).toContain('Pelago')
      expect(extendInfo.NSDocumentsFolderUsageDescription).toContain('Pelago')
      expect(extendInfo.NSDownloadsFolderUsageDescription).toContain('Pelago')
      expect(extendInfo.NSBonjourServices).toEqual(['_http._tcp', '_https._tcp'])

      for (const [key, value] of Object.entries(extendInfo)) {
        if (typeof value === 'string') {
          expect(value, `mac.extendInfo.${key} must not leak Orca`).not.toMatch(/\bOrca\b/)
        }
      }
    }

    const customBundleCfg = applyZtcElectronBuilderOverrides(upstream, {
      env: {
        ZTC_ORCA_RELEASE: '1',
        ZTC_BUILD_VERSION: '0.2.0',
        PELAGO_MAC_APP_ID: 'ai.pelago.desktop'
      },
      argv: ['node', 'electron-builder', '--mac'],
      platform: 'darwin'
    })
    expect(customBundleCfg.appId).toBe('ai.pelago.desktop')
    expect(customBundleCfg.mac?.appId).toBe('ai.pelago.desktop')
  })

  it('switches macOS helper folder usage descriptions to Pelago only when ZTC_ORCA_RELEASE=1', () => {
    const {
      MACOS_FOLDER_USAGE_DESCRIPTIONS,
      PELAGO_MACOS_FOLDER_USAGE_DESCRIPTIONS,
      getMacosFolderUsageDescriptions,
      applyMacHelperFolderUsageDescriptions
    } = require(folderUsagePath)

    expect(getMacosFolderUsageDescriptions({})).toEqual(MACOS_FOLDER_USAGE_DESCRIPTIONS)
    expect(getMacosFolderUsageDescriptions({ ZTC_ORCA_RELEASE: '1' })).toEqual(
      PELAGO_MACOS_FOLDER_USAGE_DESCRIPTIONS
    )
    for (const value of Object.values(PELAGO_MACOS_FOLDER_USAGE_DESCRIPTIONS)) {
      expect(value).toContain('Pelago')
      expect(value).not.toMatch(/\bOrca\b/)
    }

    const dir = mkdtempSync(join(tmpdir(), 'pelago-mac-helper-plist-'))
    try {
      const helperPlistDir = join(
        dir,
        'Pelago.app',
        'Contents',
        'Frameworks',
        'Pelago Helper (Renderer).app',
        'Contents'
      )
      mkdirSync(helperPlistDir, { recursive: true })
      const plistPath = join(helperPlistDir, 'Info.plist')
      writeFileSync(plistPath, JSON.stringify({ CFBundleName: 'Pelago Helper (Renderer)' }))

      const mockRun = (_bin, args) => {
        if (args.includes('json')) {
          return readFileSync(plistPath, 'utf8')
        }
        return ''
      }

      applyMacHelperFolderUsageDescriptions(join(dir, 'Pelago.app'), 'Pelago', mockRun, {
        ZTC_ORCA_RELEASE: '1'
      })
      const pelagoWritten = JSON.parse(readFileSync(plistPath, 'utf8'))
      expect(pelagoWritten.NSDesktopFolderUsageDescription).toContain('Pelago')
      expect(pelagoWritten.NSDocumentsFolderUsageDescription).toContain('Pelago')
      expect(pelagoWritten.NSDownloadsFolderUsageDescription).toContain('Pelago')

      applyMacHelperFolderUsageDescriptions(join(dir, 'Pelago.app'), 'Pelago', mockRun, {})
      const upstreamWritten = JSON.parse(readFileSync(plistPath, 'utf8'))
      expect(upstreamWritten.NSDesktopFolderUsageDescription).toContain('Orca')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aligns Linux desktop entry, maintainer metadata, and AppImage/deb/rpm artifact names under ZTC_ORCA_RELEASE=1', () => {
    const upstream = loadUpstreamConfig()
    const { applyZtcElectronBuilderOverrides } = require(overridesPath)

    const linuxViaFlag = applyZtcElectronBuilderOverrides(upstream, {
      env: { ZTC_ORCA_RELEASE: '1', ZTC_BUILD_VERSION: '0.2.0' },
      argv: ['node', 'electron-builder', '--linux'],
      platform: 'win32'
    })
    const linuxViaHost = applyZtcElectronBuilderOverrides(upstream, {
      env: { ZTC_ORCA_RELEASE: '1', ZTC_BUILD_VERSION: '0.2.0' },
      argv: ['node', 'electron-builder'],
      platform: 'linux'
    })

    for (const cfg of [linuxViaFlag, linuxViaHost]) {
      expect(cfg.productName).toBe('Pelago')
      expect(cfg.copyright).toBe('Copyright © 2026 Pelago Contributors')
      expect(cfg.appId).toBe('com.stablyai.orca')
      expect(cfg.linux?.executableName).toBe('orca-ide')
      expect(cfg.linux?.desktop?.entry?.Name).toBe('Pelago')
      expect(cfg.linux?.desktop?.entry?.Comment).toBe(
        'Pelago — AI Company OS & Focused Coding Workspace'
      )
      // Preserve GNOME dock grouping and discovery fields from upstream config.
      expect(cfg.linux?.desktop?.entry?.StartupWMClass).toBe('orca')
      expect(cfg.linux?.desktop?.entry?.GenericName).toBe('IDE')
      expect(cfg.linux?.maintainer).toBe('Pelago Contributors')
      expect(cfg.linux?.vendor).toBe('Pelago Contributors')
      expect(cfg.appImage?.artifactName).toBe('Pelago-${version}-${arch}.${ext}')
      expect(cfg.deb?.artifactName).toBe('Pelago-${version}-${arch}.${ext}')
      expect(cfg.rpm?.artifactName).toBe('Pelago-${version}-${arch}.${ext}')
    }
  })

  it('exposes both pelago and orca CLI bins in package.json', () => {
    const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
    expect(pkg.bin?.orca).toBe('./out/cli/index.js')
    expect(pkg.bin?.pelago).toBe('./out/cli/index.js')
  })

  it('ships a dedicated Pelago Windows cmd shim preferring pelago.exe with orca.exe fallback', () => {
    const cmdPath = resolve(import.meta.dirname, '../../../resources/win32/bin/pelago.cmd')
    const content = readFileSync(cmdPath, 'utf8')
    expect(content).toContain('set "LAUNCHER=%SCRIPT_DIR%pelago.exe"')
    expect(content).toContain('if not exist "%LAUNCHER%" set "LAUNCHER=%SCRIPT_DIR%orca.exe"')
    expect(content).toContain('Pelago CLI launcher')
    expect(content).toContain('pelago.cmd cannot safely forward orchestration message bodies.')
    expect(content).not.toContain('Orca CLI launcher')
    expect(content).not.toContain('orca.cmd cannot safely forward')
    expect(content).not.toContain('%~1')
  })

  it.runIf(process.platform === 'win32')(
    'blocks orchestration messaging subcommands even when preceded by global flags in pelago.cmd',
    () => {
      const cmdSource = resolve(import.meta.dirname, '../../../resources/win32/bin/pelago.cmd')
      const dir = mkdtempSync(join(tmpdir(), 'pelago-cmd-sec-'))
      try {
        const cmdCopy = join(dir, 'pelago.cmd')
        copyFileSync(cmdSource, cmdCopy)
        const stubExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'hostname.exe')
        copyFileSync(stubExe, join(dir, 'pelago.exe'))
        for (const args of [
          ['--json', 'orchestration', 'send', '--text', 'hello & echo PELAGO_INJECTED'],
          ['--environment', 'prod', 'orchestration', 'reply', '--text', 'hi'],
          ['--json', 'orchestration', 'ask', '--text', 'hi'],
          ['', 'orchestration', 'send', '--text', 'hi']
        ]) {
          let exitCode = 0
          let stdout = ''
          let stderr = ''
          try {
            stdout = execFileSync('cmd.exe', ['/d', '/c', cmdCopy, ...args], {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
              timeout: 5_000
            })
          } catch (error) {
            exitCode = error.status ?? -1
            stdout = String(error.stdout ?? '')
            stderr = String(error.stderr ?? '')
          }
          expect(exitCode).toBe(2)
          expect(stderr).toContain('pelago.cmd cannot safely forward orchestration message bodies.')
          expect(`${stdout}\n${stderr}`).not.toContain('PELAGO_INJECTED')
        }

        let safeStdout = ''
        let safeStderr = ''
        try {
          safeStdout = execFileSync(
            'cmd.exe',
            ['/d', '/c', cmdCopy, 'status', '--text', 'hello & echo PELAGO_INJECTED'],
            {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
              timeout: 5_000
            }
          )
        } catch (error) {
          safeStdout = String(error.stdout ?? '')
          safeStderr = String(error.stderr ?? '')
          expect(error.status).not.toBe(2)
        }
        expect(`${safeStdout}\n${safeStderr}`).not.toContain('PELAGO_INJECTED')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  )
})
