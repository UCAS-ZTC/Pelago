// In-place text writes run on an already authorized real path, so a link there must be refused:
// following it would let a swapped-in link redirect the write outside the authorized folder.
import { lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import { localBotHomeFilesystem } from '../../bots/bot-home'
import { writeLocalTextFileWithDiskPrecondition } from './local-disk-write-precondition'

// Windows needs a privilege to make file links, and has no O_NOFOLLOW.
describe.skipIf(process.platform === 'win32')('in-place text writes at a symlink', () => {
  let dir: string
  let outside: string
  let link: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pelago-symlink-write-'))
    outside = join(dir, 'outside.txt')
    link = join(dir, 'link.txt')
    await writeFile(outside, 'before')
    await symlink('outside.txt', link)
  })
  afterEach(async () => {
    expect(await readFile(outside, 'utf8')).toBe('before')
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    await rm(dir, { recursive: true, force: true })
  })

  it.each([
    ['guarded', { expectedSignature: getDiskBaselineSignature('before') }],
    ['unguarded', undefined]
  ])('refuses a %s write', async (_name, guard) => {
    await expect(writeLocalTextFileWithDiskPrecondition(link, 'after', guard)).rejects.toMatchObject(
      { code: 'ELOOP' }
    )
  })

  it('refuses a link an employee planted in its own home', async () => {
    await expect(localBotHomeFilesystem.replaceText(link, 'before', 'after')).rejects.toMatchObject({
      code: 'ELOOP'
    })
  })
})
