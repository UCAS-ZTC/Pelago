import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getManagedWslCliDir,
  getWslCliCommandName,
  getWslCliCommandNames
} from './wsl-managed-cli'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-wsl-cli-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('wsl-managed-cli dual pelago + orca-ide launchers', () => {
  it('uses pelago as packaged primary command while keeping orca-ide compatibility alias', () => {
    expect(getWslCliCommandName(true)).toBe('pelago')
    expect(getWslCliCommandNames(true)).toEqual(['pelago', 'orca-ide'])
    expect(getWslCliCommandNames(false)).toContain('pelago')
    expect(getWslCliCommandNames(false)).toContain('orca-ide')
  })

  it('publishes both pelago and orca-ide launcher scripts alongside the PowerShell bridge', () => {
    const userDataPath = makeTempDir()
    const resourcesPath = makeTempDir()
    const binDir = join(resourcesPath, 'bin')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'pelago.exe'), 'stub', 'utf8')

    const dir = getManagedWslCliDir({
      isPackaged: true,
      userDataPath,
      resourcesPath
    })
    expect(dir).not.toBeNull()
    expect(existsSync(join(dir!, 'pelago'))).toBe(true)
    expect(existsSync(join(dir!, 'orca-ide'))).toBe(true)
    expect(existsSync(join(dir!, 'orca-wsl-bridge.ps1'))).toBe(true)
    expect(readFileSync(join(dir!, 'pelago'), 'utf8')).toBe(
      readFileSync(join(dir!, 'orca-ide'), 'utf8')
    )
  })
})
