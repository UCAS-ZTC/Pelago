import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CliInstaller } from '../cli-installer'
import {
  getBundledLauncherPath,
  resolveBundledCliLauncherPath
} from './bundled-cli-launcher-path'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class InspectableCliInstaller extends CliInstaller {
  checkManagedSymlinkTarget(resolvedTarget: string, launcherPath: string): boolean {
    return this.isManagedSymlinkTarget(resolvedTarget, launcherPath)
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('bundled CLI launcher path resolution', () => {
  it('keeps synchronous getBundledLauncherPath pure path-only, preferring bin/pelago(.exe) with optional exists fallback', () => {
    expect(getBundledLauncherPath('win32', '/nonexistent/resources')).toBe(
      join('/nonexistent/resources', 'bin', 'pelago.exe')
    )
    expect(getBundledLauncherPath('darwin', '/nonexistent/resources')).toBe(
      join('/nonexistent/resources', 'bin', 'pelago')
    )
    expect(getBundledLauncherPath('linux', '/nonexistent/resources')).toBe(
      join('/nonexistent/resources', 'bin', 'orca-ide')
    )

    const onlyLegacyOrca = (candidate: string): boolean => candidate.endsWith('orca.exe')
    expect(
      getBundledLauncherPath('win32', '/legacy/resources', { exists: onlyLegacyOrca })
    ).toBe(join('/legacy/resources', 'bin', 'orca.exe'))

    const bothPresent = (candidate: string): boolean =>
      candidate.endsWith('pelago.exe') || candidate.endsWith('orca.exe')
    expect(getBundledLauncherPath('win32', '/modern/resources', { exists: bothPresent })).toBe(
      join('/modern/resources', 'bin', 'pelago.exe')
    )
  })

  it('prefers bin/pelago.exe on win32 asynchronously and falls back to bin/orca.exe otherwise', async () => {
    const resourcesDir = makeTempDir('pelago-cli-win-')
    mkdirSync(join(resourcesDir, 'bin'), { recursive: true })
    expect(await resolveBundledCliLauncherPath('win32', resourcesDir)).toBeNull()

    writeFileSync(join(resourcesDir, 'bin', 'orca.exe'), 'orca')
    expect(await resolveBundledCliLauncherPath('win32', resourcesDir)).toBe(
      join(resourcesDir, 'bin', 'orca.exe')
    )

    writeFileSync(join(resourcesDir, 'bin', 'pelago.exe'), 'pelago')
    expect(await resolveBundledCliLauncherPath('win32', resourcesDir)).toBe(
      join(resourcesDir, 'bin', 'pelago.exe')
    )
  })

  it('prefers bin/pelago on darwin asynchronously and falls back to bin/orca otherwise', async () => {
    const resourcesDir = makeTempDir('pelago-cli-mac-')
    mkdirSync(join(resourcesDir, 'bin'), { recursive: true })
    writeFileSync(join(resourcesDir, 'bin', 'orca'), '#!/bin/sh\n')
    expect(await resolveBundledCliLauncherPath('darwin', resourcesDir)).toBe(
      join(resourcesDir, 'bin', 'orca')
    )

    writeFileSync(join(resourcesDir, 'bin', 'pelago'), '#!/bin/sh\n')
    expect(await resolveBundledCliLauncherPath('darwin', resourcesDir)).toBe(
      join(resourcesDir, 'bin', 'pelago')
    )
  })
})

describe('CliInstaller pelago primary registration & upgrade safety', () => {
  it('reports pelago as commandName and detects existing resources/bin PATH entries on packaged win32', async () => {
    const root = makeTempDir('pelago-installer-win-')
    const binDir = join(root, 'resources', 'bin')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'orca.exe'), 'orca')
    writeFileSync(join(binDir, 'pelago.exe'), 'pelago')

    const installer = new CliInstaller({
      platform: 'win32',
      isPackaged: true,
      userDataPath: join(root, 'userData'),
      resourcesPath: join(root, 'resources'),
      execPath: join(root, 'Orca.exe'),
      appPath: join(root, 'resources', 'app.asar'),
      homePath: root,
      localAppDataPath: join(root, 'LocalAppData'),
      userPathReader: async () => ({
        state: 'success',
        value: `C:\\Windows\\System32;${binDir}`,
        expandable: false
      })
    })

    const status = await installer.getStatus()
    expect(status.commandName).toBe('pelago')
    expect(status.commandPath).toBe(join(binDir, 'pelago.exe'))
    expect(status.state).toBe('installed')
    expect(status.pathConfigured).toBe(true)
  })

  it('stays compatible with packaged win32 layouts that only have orca.exe on disk', async () => {
    const root = makeTempDir('pelago-installer-win-legacy-')
    const binDir = join(root, 'resources', 'bin')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'orca.exe'), 'orca')

    const installer = new CliInstaller({
      platform: 'win32',
      isPackaged: true,
      userDataPath: join(root, 'userData'),
      resourcesPath: join(root, 'resources'),
      execPath: join(root, 'Orca.exe'),
      appPath: join(root, 'resources', 'app.asar'),
      homePath: root,
      localAppDataPath: join(root, 'LocalAppData'),
      userPathReader: async () => ({
        state: 'success',
        value: binDir,
        expandable: false
      })
    })

    const status = await installer.getStatus()
    expect(status.commandName).toBe('pelago')
    expect(status.commandPath).toBe(join(binDir, 'orca.exe'))
    expect(status.state).toBe('installed')
  })

  it('recognizes legacy macOS bin/orca bundle symlinks as managed when upgrading to bin/pelago', () => {
    const root = makeTempDir('pelago-installer-mac-upgrade-')
    const installer = new InspectableCliInstaller({
      platform: 'darwin',
      isPackaged: true,
      userDataPath: join(root, 'userData'),
      resourcesPath: '/Applications/Pelago.app/Contents/Resources',
      execPath: '/Applications/Pelago.app/Contents/MacOS/Pelago',
      appPath: '/Applications/Pelago.app/Contents/Resources/app.asar',
      homePath: root
    })

    const newLauncher = '/Applications/Pelago.app/Contents/Resources/bin/pelago'
    expect(
      installer.checkManagedSymlinkTarget(
        '/Applications/Orca.app/Contents/Resources/bin/orca',
        newLauncher
      )
    ).toBe(true)
    expect(
      installer.checkManagedSymlinkTarget(
        '/Applications/Pelago.app/Contents/Resources/bin/pelago',
        newLauncher
      )
    ).toBe(true)
    expect(
      installer.checkManagedSymlinkTarget('/opt/unrelated-tool/bin/pelago', newLauncher)
    ).toBe(false)
    expect(
      installer.checkManagedSymlinkTarget('/opt/unrelated-tool/bin/orca', newLauncher)
    ).toBe(false)
  })

  it('uses Pelago branding in conflict refusal errors on symlink platforms', async () => {
    const root = makeTempDir('pelago-installer-conflict-')
    const binDir = join(root, 'resources', 'bin')
    const conflictPath = join(root, 'pelago')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'pelago'), '#!/bin/sh\n')
    writeFileSync(conflictPath, '#!/bin/sh\necho foreign\n')

    const installer = new CliInstaller({
      platform: 'darwin',
      isPackaged: true,
      userDataPath: join(root, 'userData'),
      resourcesPath: join(root, 'resources'),
      execPath: join(root, 'Pelago'),
      appPath: join(root, 'resources', 'app.asar'),
      homePath: root,
      commandPathOverride: conflictPath
    })

    await expect(installer.install()).rejects.toThrow(/Refusing to replace non-Pelago command/)
    await expect(installer.remove()).rejects.toThrow(/Refusing to remove non-Pelago command/)
  })
})
