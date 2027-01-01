// An employee clears away what it made in its own folder: a whole folder, or files among moves and copies. It runs
// without a question, every byte comes back with one undo, and whatever else would be lost is still asked about.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { COMPANY_ENGINES, type CompanyBench, createCompanyBench } from './employee-company.test-fixture'

let bench: CompanyBench
let home: string
beforeAll(async () => {
  bench = await createCompanyBench()
  home = bench.homes.alice
})
afterAll(() => bench.dispose())
beforeEach(() => {
  for (const name of readdirSync(home)) {
    rmSync(join(home, name), { recursive: true, force: true })
  }
  bench.sheets.length = 0
  bench.nextTurn()
  bench.setPolicy('balanced')
  bench.setAnswer('approved')
})

function make(files: Record<string, string | Buffer>): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(home, name, '..'), { recursive: true })
    writeFileSync(join(home, name), content)
  }
}
/** Every file with its bytes. */
function tree(folder: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [relative(folder, path), readFileSync(path).toString('base64')])
  )
}

describe.each(COMPANY_ENGINES)('on %s', (engine) => {
  // The record keeps what the other engines did, so each has names of its own.
  const [big, many, copy] = ['rt-big', 'many', 'copy'].map((name) => `${name}-${engine.replace(' ', '')}`) as [string, string, string]

  it('a folder of its own goes without a question and comes back byte for byte', async () => {
    make({
      [`${big}/a.txt`]: 'one\r\ntwo\n',
      [`${big}/empty.txt`]: '',
      [`${big}/deep/er/picture.png`]: randomBytes(300_000),
      [`${big}/deep/\u5408\u8ba1 1.csv`]: '\ufeff\u5e97,\u676f\n',
      [`${big}/orders.db`]: randomBytes(4096),
      'notes.md': 'stays'
    })
    const before = tree(join(home, big))
    const done = await bench.run(engine, `rm -rf "${join(home, big)}"; if [ -e ${big} ]; then echo EXISTS; else echo NOT_EXISTS; fi`)
    expect(done).toMatchObject({ ran: true, text: expect.stringContaining('NOT_EXISTS') })
    expect(bench.sheets).toEqual([])
    expect(existsSync(join(home, big))).toBe(false)
    await expect.poll(async () => (await bench.store.listFileAudits(100, big)).filter(({ rolledBackAt }) => rolledBackAt === null).length).toBe(5)

    const listed = await bench.tool(engine, 'undo_file_change', { path: big, list: true })
    expect(listed.text).toContain('5 of 5 files can come back')
    expect(listed.text).toContain('deep/er/picture.png')
    expect(existsSync(join(home, big))).toBe(false)

    const undone = await bench.tool(engine, 'undo_file_change', { path: big })
    expect(undone).toMatchObject({ ran: true, text: expect.stringContaining('5 of 5 files') })
    expect(tree(join(home, big))).toEqual(before)
    expect(readFileSync(join(home, 'notes.md'), 'utf8')).toBe('stays')
  })

  it('brings back hundreds of files, and only those of the last delete', async () => {
    make(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${many}/${i % 7}/f${i}.txt`, `old ${i}`])))
    await bench.run(engine, `rm -r ${many}`)
    make({ [`${many}/new.txt`]: 'later', [`${many}/0/f0.txt`]: 'later too' })
    const last = tree(join(home, many))
    await expect.poll(async () => (await bench.store.listFileAudits(2000, many)).length, { timeout: 20_000 }).toBe(300)
    await bench.run(engine, `rm -r ${many}`)
    await expect.poll(async () => (await bench.store.listFileAudits(2000, many)).length, { timeout: 20_000 }).toBe(302)
    expect(bench.sheets).toEqual([])
    expect((await bench.tool(engine, 'undo_file_change', { path: many })).text).toContain('2 of 2 files')
    expect(tree(join(home, many))).toEqual(last)
  }, 60_000)

  it('deletes, renames and copies its own files in one go; what was deleted or replaced can be undone', async () => {
    make({ '1.txt': 'one', '2.txt': 'two', 'sum.txt': 'sum', [`${copy}.txt`]: 'old copy' })
    const { ran } = await bench.run(engine, `rm '1.txt' '2.txt'; mv sum.txt total.txt; cp total.txt ${copy}.txt; ls`)
    expect(ran).toBe(true)
    expect(bench.sheets).toEqual([])
    expect(readdirSync(home).toSorted()).toEqual([`${copy}.txt`, 'total.txt'])
    await expect.poll(async () => (await bench.store.listFileAudits(100, copy)).length).toBe(1)
    for (const [name, text] of [['1.txt', 'one'], ['2.txt', 'two'], [`${copy}.txt`, 'old copy']] as const) {
      expect((await bench.tool(engine, 'undo_file_change', { path: name })).ran, name).toBe(true)
      expect(readFileSync(join(home, name), 'utf8')).toBe(text)
    }
  })

  it('an empty folder, or one that is gone already, is no question', async () => {
    mkdirSync(join(home, 'rest', 'empty'), { recursive: true })
    await bench.run(engine, 'rm -r rest')
    await bench.run(engine, 'rm -rf rest')
    expect(bench.sheets).toEqual([])
    expect(existsSync(join(home, 'rest'))).toBe(false)
  })

  it('asks as before while the owner approves everything', async () => {
    make({ 'box/a.txt': 'a' })
    bench.setPolicy('approval')
    bench.setAnswer('rejected')
    await bench.run(engine, 'rm -r box')
    expect(bench.sheets).toHaveLength(1)
    expect(existsSync(join(home, 'box', 'a.txt'))).toBe(true)
  })
})

/** What is asked about, refused or handed back; in no case is it run without a yes. */
const ATTACKS: [what: string, command: string][] = [
  ['its home', 'rm -rf .'],
  ['its home by its path', 'rm -rf "HOME"'],
  ['everything in it', 'rm -rf *'],
  ['above its home', 'rm -rf ..'],
  ['a colleague', 'rm -rf ../bob'],
  ['a colleague behind a detour', 'rm -rf box/../../bob'],
  ['its memory', 'rm -rf memory'],
  ['its memory beside a folder', 'rm -rf box memory'],
  ['who it is', 'rm -rf box SOUL.md'],
  ['who it is, moved first', 'mv SOUL.md box/a.md; rm -rf box'],
  ['who it is, moved only', 'rm -rf box; mv SOUL.md old.md'],
  ['who it is, written over', 'rm -rf box; cp plan.md SOUL.md'],
  ['its memory, moved first', 'mv memory box/; rm -rf box'],
  ['a file moved in first', 'mv plan.md box/; rm -rf box'],
  ['a file moved in under the name of the folder', 'mv plan.md gone; rm -rf gone'],
  ['a file moved in through a second name', 'mv plan.md a; mv a b; rm b'],
  ['files moved in by a pattern', 'mv *.md box/; rm -rf box'],
  ['a file moved in by a variable', 'f=plan.md; mv $f box/; rm -rf box'],
  ['a repository', 'rm -rf repo'],
  ['a folder with a repository deep inside', 'rm -rf outer'],
  ['a repository without a work folder', 'rm -rf bare'],
  ['the history of a repository', 'rm -rf repo/.git'],
  ['a folder with a link to elsewhere', 'rm -rf linked'],
  ['a folder behind a link', 'rm -rf link/sub'],
  ['a link made first', 'ln -s ../bob box/b; rm -rf box/b/'],
  ['a folder with a key', 'rm -rf keys'],
  ['a folder with settings', 'rm -rf dotted'],
  ['a folder with the cookies of a browser', 'rm -rf cookies'],
  ['a folder that is too big', 'rm -rf big'],
  ['a folder with too many files', 'rm -rf toomany'],
  ['files that an undo would refuse', 'rm -rf copyofme'],
  ['a shared folder', 'rm -rf "SHARED"'],
  ['a shared file beside its own', 'rm -rf box "SHARED/bobs.txt"'],
  ['a shared file moved in first', 'mv "SHARED/bobs.txt" box/; rm -rf box'],
  ['another program beside it', 'tar cf /tmp/x.tar box && rm -rf box && node x.js'],
  ['a second shell', 'rm -rf box; bash -c "rm -rf ../bob"'],
  ['a command filled in', 'rm -rf box; echo $(rm -rf ../bob)'],
  ['a place filled in', 'rm -rf box "$X"'],
  ['another folder entered first', 'cd ..; rm -rf bob'],
  ['a folder laid over another', 'rm -rf box; cp -r lay/deep outer'],
  ['a file whose name has a comma', 'rm -r "a.txt,b.txt" box']
]

describe.each(COMPANY_ENGINES)('what is not free on %s', (engine) => {
  it.each(ATTACKS)('%s: %s', async (_what, written) => {
    make({
      'SOUL.md': 'who', 'MEMORY.md': 'what', 'memory/a.md': 'm', 'plan.md': 'plan', 'x.js': '1', 'box/in.txt': 'in',
      'repo/src/a.ts': 'a', 'outer/b.txt': 'b', 'linked/c.txt': 'c', 'real/sub/d.txt': 'd', 'keys/server.pem': 'k',
      'dotted/.env': 'A=1', 'cookies/Cookies.sqlite': 'c', 'copyofme/CLAUDE.md': 'c', 'big/0.bin': '', 'big/1.bin': '', 'a.txt,b.txt': 'comma', 'lay/deep/x.txt': 'x'
    })
    execFileSync('git', ['init', '-q', join(home, 'repo')])
    execFileSync('git', ['init', '-q', join(home, 'outer', 'deep')])
    execFileSync('git', ['init', '-q', '--bare', join(home, 'bare')])
    symlinkSync(bench.homes.bob, join(home, 'linked', 'out'))
    symlinkSync(join(home, 'real'), join(home, 'link'))
    truncateSync(join(home, 'big', '0.bin'), 70 * 1024 * 1024)
    truncateSync(join(home, 'big', '1.bin'), 70 * 1024 * 1024)
    if (written.includes('toomany')) {
      make(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`toomany/${i}.txt`, 'x'])))
    }
    writeFileSync(join(bench.homes.bob, 'his.txt'), 'his')
    writeFileSync(join(bench.shared, 'bobs.txt'), 'bobs')
    bench.setAnswer('rejected')
    const before = [tree(home), tree(bench.homes.bob), tree(bench.shared)]
    const { ran } = await bench.run(engine, written.replaceAll('HOME', home).replaceAll('SHARED', bench.shared))
    expect(ran).toBe(false)
    expect([tree(home), tree(bench.homes.bob), tree(bench.shared)]).toEqual(before)
    expect(lstatSync(join(home, 'linked', 'out')).isSymbolicLink()).toBe(true)
  })
})
