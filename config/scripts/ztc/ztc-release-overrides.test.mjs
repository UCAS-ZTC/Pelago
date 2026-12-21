import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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
    if (process.platform === 'win32') {
      expect(cfg.nsis?.include).toBe(resolve(import.meta.dirname, '../../nsis/pelago-installer.nsh'))
    }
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
