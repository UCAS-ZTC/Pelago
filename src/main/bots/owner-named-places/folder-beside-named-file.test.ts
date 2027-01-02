import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { evaluateExternalReadAccess } from './external-read-evaluate'
import { resetToldOfFoldersForTests } from './folder-beside-named-file'

describe('the folder around a file the owner named', () => {
  let root: string
  let folder: string
  let draft: string
  beforeEach(() => {
    resetToldOfFoldersForTests()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'beside-')))
    folder = join(root, 'material')
    mkdirSync(join(root, 'home'))
    mkdirSync(folder)
    draft = join(folder, 'fair.md')
    writeFileSync(draft, '# Reading day')
    writeFileSync(join(folder, 'salaries.md'), 'secret')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const look = (rawPath: string, sessionId = 'chief', files = [draft]) =>
    evaluateExternalReadAccess({
      rawPath,
      sessionId,
      launchDirectory: join(root, 'home'),
      readonlyAllowedFiles: files,
      actsForOwner: true
    })

  it('is handed back once, and the owner is asked when it is looked at again', async () => {
    expect(await look(draft)).toEqual({ kind: 'internal' })
    const first = await look(folder)
    expect(first).toMatchObject({ kind: 'forbidden', reason: expect.stringContaining('fair.md is open to you') })
    expect(await look(folder)).toMatchObject({ kind: 'ask_read_grant', grant: { kind: 'dir', path: folder } })
    // Another chat is told for itself.
    expect((await look(folder, 'planning')).kind).toBe('forbidden')
  })

  it('opens nothing: another file in it is asked about, and so is a folder with no named file', async () => {
    await look(folder)
    expect((await look(join(folder, 'salaries.md'))).kind).toBe('ask_read_grant')
    expect((await look(folder, 'other', [])).kind).toBe('ask_read_grant')
  })
})
