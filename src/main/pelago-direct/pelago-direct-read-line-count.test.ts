// "How many lines are in it?" is answered from the header of a read, so that header must be right.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execDirectReadFile } from './pelago-direct-read-doc'

type ReadContext = Parameters<typeof execDirectReadFile>[1]

let folder: string
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'pelago-read-lines-'))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

async function read(content: string, args: Record<string, unknown> = {}): Promise<string> {
  writeFileSync(join(folder, 'orders.csv'), content)
  const context = {
    launchDirectory: folder,
    signal: new AbortController().signal
  } as unknown as ReadContext
  return (await execDirectReadFile({ path: 'orders.csv', ...args }, context)).text
}

describe('the number of lines a read reports', () => {
  it.each([
    ['ends with a line end', 'day,cups\n1,4\n2,5\n', 3],
    ['ends without one', 'day,cups\n1,4\n2,5', 3],
    ['has Windows line ends', 'day,cups\r\n1,4\r\n2,5\r\n', 3],
    ['ends with one empty line', 'day,cups\n1,4\n\n', 3],
    ['is one line', 'day,cups\n', 1],
    ['is one line end', '\n', 1]
  ])('%s', async (_name, content, count) => {
    expect(await read(content)).toContain(`(lines 1-${count} of ${count};`)
    expect(await read(content, { outline_only: true })).toContain(`${count} line(s)`)
  })
})
