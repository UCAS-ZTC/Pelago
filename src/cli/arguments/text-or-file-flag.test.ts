import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { getTextOrFileFlag } from './text-or-file-flag'

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'text-flag-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

it('takes a text from the command or, with its line breaks and quotes, from a file', async () => {
  const path = join(dir, 'job.md')
  await writeFile(path, '\uFEFF1. "Prices"\n2. Check them\n')
  expect(getTextOrFileFlag(new Map([['body', ' Do it ']]), 'body')).toBe('Do it')
  expect(getTextOrFileFlag(new Map([['body-file', path]]), 'body')).toBe('1. "Prices"\n2. Check them')
  expect(getTextOrFileFlag(new Map(), 'body')).toBeUndefined()
})

it('says what is wrong instead of sending an empty or a doubtful text', async () => {
  const path = join(dir, 'empty.md')
  await writeFile(path, '\n')
  expect(() => getTextOrFileFlag(new Map([['body-file', path]]), 'body')).toThrow('is empty')
  expect(() => getTextOrFileFlag(new Map([['body-file', join(dir, 'none.md')]]), 'body')).toThrow('file not found')
  expect(() =>
    getTextOrFileFlag(new Map([['body', 'x'], ['body-file', path]]), 'body')
  ).toThrow('not both')
})
