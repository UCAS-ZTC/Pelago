// An original Orca installed for all users, as far as Windows and our installer can see it. For GitHub's machines only.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { runCommandSync } from '../win-update-e2e/powershell-runner.mjs'
import { expect, fileList, FORMER_GUID, readIdentity, registryText } from './windows-identity.mjs'

const FOLDER = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Orca')

/** Puts it there with a program that keeps running, shortcuts and a file type, and returns its checks. */
export function installOrcaStandIn(workDir) {
  mkdirSync(path.join(FOLDER, 'resources', 'bin'), { recursive: true })
  const source = path.join(workDir, 'orca-stand-in.cs')
  writeFileSync(
    source,
    '[assembly: System.Reflection.AssemblyTitle("Orca")]\n[assembly: System.Reflection.AssemblyProduct("Orca")]\n' +
      'class Orca { static void Main() { System.Threading.Thread.Sleep(System.Threading.Timeout.Infinite); } }\n'
  )
  const exe = path.join(FOLDER, 'Orca.exe')
  const { code, stdout, stderr } = runCommandSync(
    `$ErrorActionPreference = 'Stop'; ` +
      `& "$env:WINDIR\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe" /nologo /target:winexe '/out:${exe}' '${source}'; ` +
      `Copy-Item '${exe}' '${path.join(FOLDER, 'Uninstall Orca.exe')}'; ` +
      `Copy-Item '${exe}' '${path.join(FOLDER, 'resources', 'bin', 'orca.exe')}'; ` +
      `$keys = 'HKLM:\\Software\\${FORMER_GUID}', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${FORMER_GUID}'; ` +
      `$keys | ForEach-Object { New-Item $_ -Force | Out-Null }; ` +
      `Set-ItemProperty $keys[0] InstallLocation '${FOLDER}'; Set-ItemProperty $keys[0] ShortcutName 'Orca'; ` +
      `Set-ItemProperty $keys[1] DisplayName 'Orca'; Set-ItemProperty $keys[1] DisplayVersion '1.4.329'; ` +
      `Set-ItemProperty $keys[1] UninstallString '"${path.join(FOLDER, 'Uninstall Orca.exe')}" /allusers'; ` +
      `New-Item 'HKLM:\\Software\\Classes\\Orca.Markdown\\shell\\open\\command' -Value '"${exe}" "%1"' -Force | Out-Null; ` +
      `$shell = New-Object -ComObject WScript.Shell; ` +
      `foreach ($place in 'Desktop', 'CommonPrograms') { ` +
      `  $link = $shell.CreateShortcut([Environment]::GetFolderPath($place) + '\\Orca.lnk'); ` +
      `  $link.TargetPath = '${exe}'; $link.Save() }`
  )
  if (code !== 0) {
    throw new Error(`The stand-in for Orca could not be made: ${stdout}\n${stderr}`)
  }
  writeFileSync(path.join(FOLDER, 'resources', 'app-update.yml'), 'owner: stablyai\nrepo: orca\nprovider: github\n')
  const child = spawn(exe, [], { detached: true, stdio: 'ignore' })
  child.unref()

  const state = () => {
    const seen = readIdentity()
    return JSON.stringify({
      files: fileList(FOLDER),
      registry: registryText('HKLM'),
      apps: seen.apps.filter((app) => app.name === 'Orca'),
      links: seen.links.filter((link) => link.name === 'Orca'),
      running: seen.processes.filter((process) => process.pid === child.pid).length
    })
  }
  const before = state()
  return {
    folder: FOLDER,
    checkUntouched(when) {
      expect(state() === before, `${when}: Orca has the same files, entries and shortcuts, and still runs`)
    },
    remove() {
      process.kill(child.pid)
      if (existsSync(FOLDER)) {
        rmSync(FOLDER, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
      }
    }
  }
}
