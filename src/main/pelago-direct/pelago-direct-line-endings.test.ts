import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withLineEndingsOf } from './pelago-direct-line-endings'
import { applyTextEditReplacement } from './workspace-bridge/direct-workspace-bridge'
import { LocalWorkspaceBridge } from './workspace-bridge/local-workspace-bridge'

const windowsFile = 'one\r\ntwo\r\nthree\r\n'

describe('a file from a Windows checkout', () => {
  it('is matched over several lines, and stays of one kind', () => {
    expect(applyTextEditReplacement('a.js', windowsFile, 'one\ntwo', 'ONE\nextra\nTWO', false)).toEqual({
      after: 'ONE\r\nextra\r\nTWO\r\nthree\r\n',
      count: 1
    })
    expect(applyTextEditReplacement('a.js', windowsFile, 'two', 'two\ntwo and a half', false)).toMatchObject({
      after: 'one\r\ntwo\r\ntwo and a half\r\nthree\r\n'
    })
  })

  it('leaves other files as they were', () => {
    expect(applyTextEditReplacement('a.js', 'one\ntwo\n', 'one\ntwo', 'x\r\ny', false)).toMatchObject({
      after: 'x\ny\n'
    })
    expect(withLineEndingsOf('only one line', 'a\r\nb\nc')).toBe('a\r\nb\nc')
    expect(applyTextEditReplacement('a.js', windowsFile, 'one\nthree', 'x', false)).toHaveProperty('errorText')
  })
})

describe('writing a whole file again', () => {
  let folder: string
  beforeEach(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), 'pelago-line-endings-')))
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  it('keeps the line endings it had; a new file gets what was written', async () => {
    const bridge = new LocalWorkspaceBridge(folder)
    await writeFile(join(folder, 'old.txt'), windowsFile)
    await bridge.writeTextFile('old.txt', 'four\nfive\n')
    await bridge.writeTextFile('new.txt', 'four\nfive\n')
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('four\r\nfive\r\n')
    expect(await readFile(join(folder, 'new.txt'), 'utf8')).toBe('four\nfive\n')
  })
})
