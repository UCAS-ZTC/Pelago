import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { execDirectGrepAsMeant } from './pelago-direct-grep-as-meant'

const made: string[] = []
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function records(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grep-as-meant-'))
  made.push(dir)
  mkdirSync(join(dir, 'old'))
  writeFileSync(join(dir, '1-hall.md'), 'One day costs 5200.\nLater corrected: one day costs 5600.\n')
  writeFileSync(join(dir, 'old', '1-hall.md'), 'One day costs 4000.\n')
  writeFileSync(join(dir, '2-room [new], {a}.md'), 'The deposit is 800.\n')
  writeFileSync(join(dir, '.env'), 'TOKEN=costs-nothing\n')
  return dir
}

describe('grep as the employee means it', () => {
  it('searches one file when the path names one, and only that one', async () => {
    const dir = records()
    for (const path of ['1-hall.md', join(dir, '1-hall.md')]) {
      const res = await execDirectGrepAsMeant({ pattern: 'costs', path }, { launchDirectory: dir })
      expect(res.isError).toBe(false)
      expect(res.text).toContain('5600')
      expect(res.text).not.toContain('4000')
    }
  })

  it('finds a file whose name has signs that mean something in a filter', async () => {
    const dir = records()
    const res = await execDirectGrepAsMeant(
      { pattern: 'deposit', path: '2-room [new], {a}.md' },
      { launchDirectory: dir }
    )
    expect(res.text).toContain('800')
  })

  it('reads "a|b" as two words when nothing holds it as written, and says so', async () => {
    const dir = records()
    const res = await execDirectGrepAsMeant({ pattern: 'revoked|corrected' }, { launchDirectory: dir })
    expect(res.text).toContain('searched as a regular expression')
    expect(res.text).toContain('5600')
    writeFileSync(join(dir, 'table.md'), 'name|price\n')
    const plain = await execDirectGrepAsMeant({ pattern: 'name|price' }, { launchDirectory: dir })
    expect(plain.text).toContain('table.md:1')
    expect(plain.text).not.toContain('regular expression')
  })

  it('says that nothing is there only after both ways, and never fails on a broken expression', async () => {
    const dir = records()
    const none = await execDirectGrepAsMeant({ pattern: 'cancel|refund' }, { launchDirectory: dir })
    expect(none.text).toMatch(/^No matches found .*as written and as a regular expression/)
    const broken = await execDirectGrepAsMeant({ pattern: 'cost|(' }, { launchDirectory: dir })
    expect(broken).toEqual({ text: 'No matches found for "cost|(".', isError: false })
  })

  it('opens nothing that was closed: secret files and folders outside stay out', async () => {
    const dir = records()
    const secret = await execDirectGrepAsMeant(
      { pattern: 'costs', path: '.env' },
      { launchDirectory: dir, actsForOwner: false }
    ).catch((error: Error) => ({ text: error.message }))
    expect(secret.text).not.toContain('costs-nothing')
    const outside = records()
    await expect(
      execDirectGrepAsMeant({ pattern: 'costs', path: join(outside, '1-hall.md') }, { launchDirectory: dir })
    ).rejects.toThrow()
  })
})
