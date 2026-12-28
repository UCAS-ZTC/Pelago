import type * as FsPromises from 'node:fs/promises'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acquireSkillInstallLock } from './skill-install-lock'

const refuse = vi.hoisted(() => ({
  code: 'EPERM',
  rename: (_target: string): boolean => false,
  unlink: (_path: string): boolean => false
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  const refusal = (): Error => Object.assign(new Error('refused'), { code: refuse.code })
  return {
    ...actual,
    rename: async (source: string, target: string) => {
      if (refuse.rename(target)) {
        throw refusal()
      }
      await actual.rename(source, target)
    },
    unlink: async (path: string) => {
      if (refuse.unlink(path)) {
        throw refusal()
      }
      await actual.unlink(path)
    }
  }
})

const isRelease = (path: string): boolean => path.endsWith('.released')

describe('a skill install lock that another install is reading (Windows)', () => {
  let root = ''
  let path = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-skill-lock-held-'))
    path = join(root, 'locks', `${'a'.repeat(64)}.lock`)
  })

  afterEach(async () => {
    refuse.code = 'EPERM'
    refuse.rename = () => false
    refuse.unlink = () => false
    await rm(root, { recursive: true, force: true })
  })

  it.each(['EPERM', 'EBUSY', 'EACCES'])('releases when the move is refused with %s', async (code) => {
    const release = await acquireSkillInstallLock({ path })
    refuse.code = code
    refuse.rename = isRelease
    await release()
    expect(await readdir(join(root, 'locks'))).toEqual([])
  })

  it('lets the next install in when nothing could be removed at release', async () => {
    const release = await acquireSkillInstallLock({ path })
    refuse.rename = isRelease
    refuse.unlink = () => true
    await release()
    refuse.rename = () => false
    refuse.unlink = () => false
    const next = await acquireSkillInstallLock({ path, timeoutMs: 1_000 })
    await next()
    expect(await readdir(join(root, 'locks'))).toEqual([])
  })

  it('keeps waiting when a leftover lock cannot be removed yet', async () => {
    const release = await acquireSkillInstallLock({ path })
    refuse.rename = isRelease
    refuse.unlink = () => true
    await release()
    let refusals = 2
    refuse.unlink = (target) => target.startsWith(join(path, '')) && refusals-- > 0
    const next = await acquireSkillInstallLock({ path, timeoutMs: 2_000 })
    refuse.rename = () => false
    await next()
    expect(refusals).toBeLessThanOrEqual(0)
  })

  it('still reports a failure that has nothing to do with a reader', async () => {
    const release = await acquireSkillInstallLock({ path })
    refuse.code = 'EIO'
    refuse.rename = isRelease
    await expect(release()).rejects.toMatchObject({ code: 'EIO' })
  })
})
