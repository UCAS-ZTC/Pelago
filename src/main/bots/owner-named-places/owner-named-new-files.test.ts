import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { evaluateExternalWriteAccess } from './external-write-evaluate'
import { buildExternalWriteScope } from './approved-external-write-places'
import { newFilesOfTask } from './owner-named-new-files'

let root: string
let desk: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-new-file-')))
  desk = join(root, 'desk')
  await mkdir(desk)
  await mkdir(join(root, 'other'))
  await writeFile(join(desk, 'old.docx'), 'old')
})
afterEach(() => rm(root, { recursive: true, force: true }))

const filesOf = async (task: string) =>
  (
    await newFilesOfTask([task], [
      { kind: 'dir', path: desk, lexicalPath: desk, wasSymlink: false }
    ])
  ).map((place) => place.path)

it('lets the one new file through that the task names, and nothing beside it', async () => {
  const note = join(desk, '\u8bf4\u660e.docx')
  const places = await newFilesOfTask([`\u5b58\u6210 ${note}\u91cc\uff0c\u7ea6 100 \u5b57`], [
    { kind: 'dir', path: desk, lexicalPath: desk, wasSymlink: false }
  ])
  expect(places.map((place) => place.path)).toEqual([note])
  const judge = async (rawPath: string) =>
    (
      await evaluateExternalWriteAccess({
        rawPath,
        launchDirectory: join(root, 'other'),
        externalWriteScope: buildExternalWriteScope(places, { dirs: [], files: [] }),
        actsForOwner: true,
        access: 'write'
      })
    ).kind
  expect(await judge(note)).toBe('auto')
  expect(await judge(join(desk, 'another.docx'))).toBe('ask_write_grant')
  expect(await judge(join(desk, 'old.docx'))).toBe('ask_write_grant')
})

it('knows no file that is there already, lies elsewhere, or is reached by a detour', async () => {
  await symlink(join(root, 'other'), join(desk, 'link'), 'junction')
  for (const path of [
    join(desk, 'old.docx'),
    join(root, 'other', 'note.docx'),
    `${desk}/../other/note.docx`,
    join(desk, 'link', 'note.docx'),
    join(desk, '.git', 'config.txt'),
    `${desk} 2/note.docx`
  ]) {
    expect(await filesOf(`Save it as "${path}"`), path).toEqual([])
  }
})
