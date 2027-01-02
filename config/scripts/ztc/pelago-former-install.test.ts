import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getDevInstanceIdentity } from '../../../src/main/startup/profile-startup/dev-instance-identity'

const require = createRequire(import.meta.url)
const nsisDir = resolve(import.meta.dirname, '../../nsis')
const readNsis = (file: string): string =>
  readFileSync(resolve(nsisDir, file), 'utf8').replaceAll('\r\n', '\n')
const code = (file: string): string =>
  readNsis(file)
    .split('\n')
    .filter((line) => !line.trim().startsWith(';'))
    .join('\n')

const { PELAGO_WIN_APP_ID, PELAGO_WIN_EXECUTABLE_NAME } = require(
  '../../ztc-release-overrides.cjs'
) as { PELAGO_WIN_APP_ID: string; PELAGO_WIN_EXECUTABLE_NAME: string }

/** The registration electron-builder derives from an appId (NsisTarget: UUID.v5(appId, its namespace)). */
function installerGuid(appId: string): string {
  const namespace = Buffer.from('50e065bc313411e69bab38c9862bdaf3', 'hex')
  const hash = createHash('sha1').update(namespace).update(appId).digest().subarray(0, 16)
  hash[6] = (hash[6] & 0x0f) | 0x50
  hash[8] = (hash[8] & 0x3f) | 0x80
  return hash.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

describe('Pelago has a Windows identity of its own', () => {
  const formerNsh = code('pelago-former-install.nsh')

  it('looks for the former Pelago under the registration of com.stablyai.orca', () => {
    const former = installerGuid('com.stablyai.orca')
    expect(formerNsh).toContain(`PELAGO_FORMER_INSTALL_KEY "Software\\${former}"`)
    expect(formerNsh).toContain(
      `PELAGO_FORMER_UNINSTALL_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${former}"`
    )
    expect(installerGuid(PELAGO_WIN_APP_ID)).not.toBe(former)
  })

  it('shows notifications under the appId that the installer writes into the shortcuts', () => {
    expect(getDevInstanceIdentity(false).appUserModelId).toBe(PELAGO_WIN_APP_ID)
  })

  it('finds the main program by the name the package gives it', () => {
    expect(`${PELAGO_WIN_EXECUTABLE_NAME}.exe`).toBe('Pelago.exe')
    const launcher = readFileSync(
      resolve(import.meta.dirname, '../../../native/windows-cli-launcher/src/main.rs'),
      'utf8'
    )
    expect(launcher).toContain('["Pelago.exe", "Orca.exe"]')
  })

  it('never looks at programs for all users, never starts an uninstaller, never touches data', () => {
    expect(formerNsh).not.toMatch(/\bHKLM\b|HKEY_LOCAL_MACHINE|SHELL_CONTEXT/)
    expect(formerNsh).not.toMatch(/^\s*(?:Exec|ExecWait|ExecShell|nsExec::)/m)
    expect(formerNsh).not.toMatch(/\$APPDATA|\.orca\b|RMDir \/r/)
  })

  it('removes the shared registration only when it is that of the former Pelago', () => {
    const forget = formerNsh.slice(
      formerNsh.indexOf('Function PelagoForgetFormerInstall'),
      formerNsh.length
    )
    const guard = forget.indexOf('${If} $pelagoFormerRegistered == "1"')
    const sameFolder = forget.indexOf('${If} $R0 == $pelagoFormerDir')
    const removal = forget.indexOf('DeleteRegKey HKCU "${PELAGO_FORMER_UNINSTALL_KEY}"')
    expect(guard).toBeGreaterThan(0)
    expect(sameFolder).toBeGreaterThan(guard)
    expect(removal).toBeGreaterThan(sameFolder)
    expect(formerNsh.split('DeleteRegKey HKCU "${PELAGO_FORMER_').length).toBe(3)
  })

  it('takes the former program away only after the new files were verified', () => {
    const progress = code('pelago-progress.nsh')
    expect(progress.indexOf('!insertmacro PELAGO_RETIRE_FORMER_INSTALL')).toBeGreaterThan(
      progress.indexOf('!insertmacro PELAGO_POST_INSTALL_VERIFY')
    )
    const hooks = code('orca-installer-hooks.nsh')
    expect(hooks.indexOf('!insertmacro PELAGO_FORGET_FORMER_INSTALL')).toBeGreaterThan(
      hooks.indexOf('!insertmacro PELAGO_POST_INSTALL_VERIFY')
    )
  })

  it('keeps what an Orca of the same user shares when Pelago is removed', () => {
    expect(code('orca-other-install-check.nsh')).toContain(
      'HKCU "${PELAGO_FORMER_INSTALL_KEY}" "${PELAGO_FORMER_EXE}" ${OUT}'
    )
    const hooks = code('orca-installer-hooks.nsh')
    const daemon = hooks.indexOf('taskkill /F /IM "orca-terminal-daemon.exe"')
    expect(hooks.lastIndexOf('${if} $1 == "none"', daemon)).toBeGreaterThan(
      hooks.indexOf('!macro customUnInstall')
    )
  })
})
