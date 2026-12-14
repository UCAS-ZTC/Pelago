import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveWindowsUpdateInstallDirectory } from './windows-update-install-directory'

const roots: string[] = []

function installLayout(
  directory: string,
  options: { exeName?: string; uninstallerName?: string } = {}
): string {
  const exeName = options.exeName ?? 'Orca.exe'
  const uninstallerName = options.uninstallerName ?? 'Uninstall Orca.exe'
  mkdirSync(join(directory, 'locales'), { recursive: true })
  mkdirSync(join(directory, 'resources'), { recursive: true })
  writeFileSync(join(directory, exeName), '')
  writeFileSync(join(directory, uninstallerName), '')
  return directory
}

describe('resolveWindowsUpdateInstallDirectory', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true })
    }
  })

  // Pinning the uninstaller's staging copy registers a Temp folder as InstallLocation (#54220).
  it('pins moved installs for Orca and Pelago layouts, but never the uninstaller staging copy', () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-install-directory-'))
    roots.push(root)

    // Legacy v0.1.x Orca layout
    expect(
      resolveWindowsUpdateInstallDirectory(
        'win32',
        join(installLayout(join(root, 'moved-orca')), 'Orca.exe')
      )
    ).toBe(join(root, 'moved-orca'))

    // Pelago in-place upgrade layout (preserved Orca.exe + Pelago uninstaller)
    expect(
      resolveWindowsUpdateInstallDirectory(
        'win32',
        join(
          installLayout(join(root, 'moved-pelago-inplace'), {
            exeName: 'Orca.exe',
            uninstallerName: 'Uninstall Pelago.exe'
          }),
          'Orca.exe'
        )
      )
    ).toBe(join(root, 'moved-pelago-inplace'))

    // Case-insensitive Pelago.exe + Uninstall Pelago.exe layout
    expect(
      resolveWindowsUpdateInstallDirectory(
        'win32',
        join(
          installLayout(join(root, 'moved-pelago-exe'), {
            exeName: 'pelago.exe',
            uninstallerName: 'UNINSTALL PELAGO.EXE'
          }),
          'pelago.exe'
        )
      )
    ).toBe(join(root, 'moved-pelago-exe'))

    // GetTempFileName does not zero-pad its hex counter, so $PLUGINSDIR can be nsk1D.tmp.
    for (const pluginsDirectory of ['nsa98FB.tmp', 'nsk1D.tmp']) {
      expect(
        resolveWindowsUpdateInstallDirectory(
          'win32',
          join(
            installLayout(join(root, pluginsDirectory, 'old-install'), {
              exeName: 'Orca.exe',
              uninstallerName: 'Uninstall Pelago.exe'
            }),
            'Orca.exe'
          )
        )
      ).toBeUndefined()
    }
  })

  it('refuses directories with unrelated user files, spaces, missing uninstallers, or non-win32 platforms', () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-install-guard-'))
    roots.push(root)

    const withUserFile = installLayout(join(root, 'has-user-file'), {
      exeName: 'Orca.exe',
      uninstallerName: 'Uninstall Pelago.exe'
    })
    writeFileSync(join(withUserFile, 'notes.txt'), 'do not delete')
    expect(
      resolveWindowsUpdateInstallDirectory('win32', join(withUserFile, 'Orca.exe'))
    ).toBeUndefined()

    const spacedDir = installLayout(join(root, 'has space'), {
      exeName: 'Orca.exe',
      uninstallerName: 'Uninstall Pelago.exe'
    })
    expect(
      resolveWindowsUpdateInstallDirectory('win32', join(spacedDir, 'Orca.exe'))
    ).toBeUndefined()

    const noUninstaller = join(root, 'missing-uninstaller')
    mkdirSync(join(noUninstaller, 'resources'), { recursive: true })
    writeFileSync(join(noUninstaller, 'Orca.exe'), '')
    expect(
      resolveWindowsUpdateInstallDirectory('win32', join(noUninstaller, 'Orca.exe'))
    ).toBeUndefined()

    const cleanDir = installLayout(join(root, 'clean-pelago'), {
      exeName: 'Orca.exe',
      uninstallerName: 'Uninstall Pelago.exe'
    })
    expect(
      resolveWindowsUpdateInstallDirectory('darwin', join(cleanDir, 'Orca.exe'))
    ).toBeUndefined()
  })
})
