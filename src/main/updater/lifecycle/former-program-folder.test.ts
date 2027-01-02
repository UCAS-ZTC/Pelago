import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formerProgramFolder, removeIfEmptyFolder } from './former-program-folder'

const installed = {
  platform: 'win32' as const,
  isPackaged: true,
  exePath: 'C:\\Users\\a\\AppData\\Local\\Programs\\Pelago\\Pelago.exe',
  localAppData: 'C:\\Users\\a\\AppData\\Local'
}

describe('the former program folder', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pelago-former-folder-'))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('is looked at only by an installed Windows program that runs elsewhere', () => {
    expect(formerProgramFolder(installed)).toBe('C:\\Users\\a\\AppData\\Local\\Programs\\orca')
    expect(formerProgramFolder({ ...installed, platform: 'linux' })).toBeNull()
    expect(formerProgramFolder({ ...installed, isPackaged: false })).toBeNull()
    expect(formerProgramFolder({ ...installed, localAppData: undefined })).toBeNull()
    expect(
      formerProgramFolder({
        ...installed,
        exePath: 'C:\\Users\\a\\AppData\\Local\\Programs\\Orca\\Pelago.exe'
      })
    ).toBeNull()
  })

  it('goes when it is empty', async () => {
    const folder = join(root, 'orca')
    await mkdir(folder)
    expect(await removeIfEmptyFolder(folder)).toBe(true)
    expect(existsSync(folder)).toBe(false)
    expect(await removeIfEmptyFolder(folder)).toBe(false)
  })

  it('stays when an original Orca is in it, or behind a link', async () => {
    const orca = join(root, 'orca')
    await mkdir(orca)
    await writeFile(join(orca, 'Orca.exe'), 'orca')
    expect(await removeIfEmptyFolder(orca)).toBe(false)
    expect(existsSync(join(orca, 'Orca.exe'))).toBe(true)

    const empty = join(root, 'empty')
    const link = join(root, 'link')
    await mkdir(empty)
    await symlink(empty, link, 'junction')
    expect(await removeIfEmptyFolder(link)).toBe(false)
    expect(existsSync(link)).toBe(true)
  })
})
