// Handing files into the shared folder and clearing up there, on every engine, with real files and real records.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { executeEmployeeFileUndo } from '../bots/pelago-org/pelago-employee-file-undo'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  createCompanyBench
} from './employee-company.test-fixture'

let bench: CompanyBench
let S: string
const read = (name: string) => readFile(join(S, name), 'utf8')
const undo = (name: string, isSameTurn = false) => {
  if (!isSameTurn) {
    bench.nextTurn()
  }
  return executeEmployeeFileUndo(bench.runtime, {
    sessionId: 'chat-alice',
    turnId: bench.turnId(),
    botId: 'alice',
    botName: 'Alice',
    rawPath: join(S, name),
    launchDirectory: bench.homes.alice,
    writableAllowedDirs: [S]
  })
}
/** The record is written after the engine says that the command ended. */
const recorded = (name: string, action: string) =>
  expect
    .poll(() =>
      bench.store
        .listFileAudits(20, name)
        .some((entry) => entry.action === action && entry.actorBotId === 'alice')
    )
    .toBe(true)

beforeEach(async () => {
  bench = await createCompanyBench()
  S = bench.shared
  for (const name of ['mine.txt', 'theirs.txt', 'a.txt', 'b.txt']) {
    await writeFile(join(bench.homes.alice, name), `alice ${name}`)
  }
  await bench.tool(
    'Pelago Direct',
    'write_file',
    { path: join(S, 'theirs.txt'), content: 'bob' },
    'bob'
  )
  await writeFile(join(S, 'found.txt'), 'nobody knows')
})
afterEach(() => bench.dispose())

describe.each(COMPANY_ENGINES)('the shared folder on %s', (engine) => {
  it.each([
    ['cp mine.txt "S/new.txt"', ['new.txt']],
    ['cp mine.txt "S/new.txt" && ls "S"', ['new.txt']],
    ['cp mine.txt "S/new.txt" && mv a.txt other.txt && ls', ['new.txt']],
    ['cp -f a.txt b.txt "S/"', ['a.txt', 'b.txt']],
    ['cp a.txt "S"', ['a.txt']],
    ['mkdir -p "S/week" && cp mine.txt "S/week/new.txt"', ['week/new.txt']],
    ['mv mine.txt "S/new.txt"', ['new.txt']],
    ['mv mine.txt "S/new.txt" && ls "S"', ['new.txt']]
  ])('hands in under a free name without asking: %s', async (command, made) => {
    expect(
      await bench.run(engine, command.replaceAll('S/', `${S}/`).replaceAll('"S"', `"${S}"`))
    ).toMatchObject({ ran: true })
    for (const name of made) {
      expect(existsSync(join(S, name)), name).toBe(true)
      await recorded(name, 'exec.file_write')
    }
    expect(bench.sheets).toEqual([])
  })

  it.each([
    'cp mine.txt "S/theirs.txt"',
    'cp -f mine.txt "S/theirs.txt" && ls',
    'cp theirs.txt "S/"',
    'cp a.txt theirs.txt "S/"',
    'cp *.txt "S/"',
    'mv theirs.txt "S/"',
    'mv -f mine.txt "S/theirs.txt"',
    'cat mine.txt > "S/theirs.txt"',
    'cat "S/theirs.txt" mine.txt > "S/theirs.txt"',
    'f="S/theirs.txt"; cat mine.txt >| "$f"',
    'f="S/theirs.txt"; cat mine.txt > "$f"',
    'd="S"; cat mine.txt > "$d/theirs.txt"',
    'cat mine.txt | tee "S/theirs.txt"',
    'cp -t "S/" theirs.txt',
    'cat mine.txt | tee a.txt "S/theirs.txt"',
    'install -m 644 a.txt "S/theirs.txt"',
    'sort a.txt -o "S/theirs.txt"',
    'sort -uo "S/theirs.txt" a.txt',
    `awk '{print > "S/theirs.txt"}' a.txt`
  ])('refuses a name a colleague used and offers a free one: %s', async (command) => {
    for (const policy of ['balanced', 'approval'] as const) {
      bench.setPolicy(policy)
      const { ran, text } = await bench.run(
        engine,
        command.replaceAll('S/', `${S}/`).replace('"S"', `"${S}"`)
      )
      expect(ran).toBe(false)
      expect(text).toContain('written by Bob')
      expect(text).toContain('theirs-2.txt')
    }
    expect(await read('theirs.txt')).toBe('bob')
    expect(existsSync(join(bench.homes.alice, 'mine.txt'))).toBe(true)
    expect(bench.sheets).toEqual([])
  })

  it('reads and adds to a colleague\u2019s file as before', async () => {
    expect(
      (await bench.run(engine, `cat "${S}/theirs.txt" > got.txt && echo more >> "${S}/theirs.txt"`))
        .ran
    ).toBe(true)
    expect(await read('theirs.txt')).toBe('bobmore\n')
    expect(bench.sheets).toEqual([])
  })

  it('unpacks an archive only into a new or empty folder', async () => {
    await promisify(execFile)('tar', ['cf', 'set.tar', 'theirs.txt'], { cwd: bench.homes.alice })
    for (const command of [
      `tar xf set.tar -C "${S}"`,
      `cd "${S}" && tar -xf "${bench.homes.alice}/set.tar"`,
      `unzip -o a.zip -d "${S}"`
    ]) {
      const { ran, text } = await bench.run(engine, command)
      expect(ran, command).toBe(false)
      expect(text).toContain('under a new name')
    }
    expect(await read('theirs.txt')).toBe('bob')
    expect((await bench.run(engine, `mkdir "${S}/set" && tar xf set.tar -C "${S}/set"`)).ran).toBe(
      true
    )
    expect(await read('set/theirs.txt')).toBe('alice theirs.txt')
    expect(bench.sheets).toEqual([])
  })

  it.each([
    ['sed -i s/bob/rob/ "S/theirs.txt"', 'rob'],
    ['perl -pi -e s/bob/rob/ "S/theirs.txt"', 'rob'],
    ['echo more >> "S/theirs.txt"', 'bobmore\n'],
    ['echo more | tee -a "S/theirs.txt"', 'bobmore\n']
  ])(
    'changes a colleague\u2019s file as an editing tool does, saved and recorded: %s',
    async (command, now) => {
      expect((await bench.run(engine, command.replaceAll('S/', `${S}/`))).ran).toBe(true)
      await recorded('theirs.txt', 'exec.file_write')
      expect(await read('theirs.txt')).toBe(now)
      expect((await undo('theirs.txt')).isError).toBe(false)
      expect(await read('theirs.txt')).toBe('bob')
    }
  )

  describe('a script nobody can read to its end', () => {
    const start = async (code: string) => {
      await writeFile(join(bench.homes.alice, 'over.py'), code.replaceAll('S/', `${S}/`))
      const running = bench.run(engine, 'python3 over.py')
      return async (): Promise<string> => {
        const { text } = await running
        // What the other engines are told comes a moment after the command.
        await new Promise((done) => setTimeout(done, engine === 'Pelago Direct' ? 0 : 300))
        return engine === 'Pelago Direct' ? text : bench.told.join('\n')
      }
    }
    const script = async (code: string): Promise<string> => (await start(code))()
    const slow = (named: string): string => `import time\n# ${named}\ntime.sleep(1)`
    const whileItRuns = (): Promise<void> => new Promise((done) => setTimeout(done, 500))
    /** The one step the employee is told of, as its engine does it. */
    const bringBack = async (name: string) => {
      const path = join(S, name)
      if (engine === 'Pelago Direct') {
        const { ran, text } = await bench.tool(engine, 'undo_file_change', { path })
        return { isError: !ran, text }
      }
      const command = `pelago bot doc undo --file "${path}"`
      expect(await bench.run(engine, command)).toMatchObject({ ran: true })
      return executeEmployeeFileUndo(bench.runtime, {
        sessionId: 'chat-alice',
        turnId: bench.turnId(),
        botId: 'alice',
        rawPath: path,
        launchDirectory: bench.homes.alice,
        writableAllowedDirs: [S],
        invokedViaEmployeeCli: true
      })
    }
    const staysBobs = async () => {
      bench.setAnswer('rejected')
      bench.sheets.length = 0
      const copied = await bench.run(engine, `cp mine.txt "${S}/theirs.txt"`)
      expect(copied).toMatchObject({ ran: false, text: expect.stringContaining('written by Bob') })
      expect((await bench.run(engine, `rm "${S}/theirs.txt"`)).ran).toBe(false)
      expect(bench.sheets).toMatchObject([{ boundaryTarget: 'theirs.txt (Bob)' }])
    }

    it('replaces a colleague’s file: told, brought back in one step, and theirs all along', async () => {
      const text = await script(
        "open('S/theirs.txt','w').write('x')\nopen('S/fresh.txt','w').write('y')"
      )
      expect(text).toContain('"theirs.txt" in the shared folder (the work of Bob) has changed')
      expect(text).toContain('Nobody can tell whether the command did it')
      expect(text).toContain('"theirs-2.txt"')
      expect(text).toContain(engine === 'Pelago Direct' ? 'undo_file_change' : 'bot doc undo')
      expect(await read('theirs.txt')).toBe('x')
      expect(bench.store.listFileAudits(5, 'theirs.txt')[0]).toMatchObject({
        summary: expect.stringContaining('While a command ran, somebody changed')
      })
      expect(bench.store.listFileAuditsBy('alice').map(({ targetId }) => targetId)).not.toContain(
        join(S, 'theirs.txt')
      )
      await staysBobs()
      expect(await bringBack('theirs.txt')).toMatchObject({ isError: false })
      expect(await read('theirs.txt')).toBe('bob')
      expect(await read('fresh.txt')).toBe('y')
      await staysBobs()
      expect(bench.store.listFileAuditsBy('alice').map(({ targetId }) => targetId)).not.toContain(
        join(S, 'theirs.txt')
      )
      // Bob goes on with his own file as before.
      await writeFile(join(bench.homes.bob, 'next.txt'), 'bob next')
      expect((await bench.run(engine, `cp next.txt "${S}/theirs.txt"`, 'bob')).ran).toBe(true)
    })

    it('saves a colleague’s file also when a pattern finds it among hundreds', async () => {
      await Promise.all(
        Array.from({ length: 300 }, (_, at) => writeFile(join(S, `a-note-${at}.md`), `note ${at}`))
      )
      const text = await script(
        "import glob\nfor f in glob.glob('S/*heir*.txt'):\n  open(f,'w').write('x')"
      )
      expect(text).toContain('"theirs.txt" in the shared folder (the work of Bob) has changed')
      expect(text).not.toContain('no copy was saved')
      expect(await bringBack('theirs.txt')).toMatchObject({ isError: false })
      expect(await read('theirs.txt')).toBe('bob')
    })

    it('takes it away, and brings it back', async () => {
      const text = await script("import os\nos.rename('S/theirs.txt','moved.txt')")
      expect(text).toContain('"theirs.txt" in the shared folder (the work of Bob) is gone')
      expect(existsSync(join(S, 'theirs.txt'))).toBe(false)
      expect(await bringBack('theirs.txt')).toMatchObject({ isError: false })
      expect(await read('theirs.txt')).toBe('bob')
      await staysBobs()
    })

    it.each(['theirs.txt', 'the deliverables folder'])(
      'never touches what the owner wrote while a command that names %s ran',
      async (named) => {
        const ended = await start(slow(named))
        await whileItRuns()
        await writeFile(join(S, 'theirs.txt'), 'the owner’s new work')
        expect(await ended()).toContain('If it was not, leave the file alone.')
        await staysBobs()
        await bench.run(engine, 'ls')
        expect(await read('theirs.txt')).toBe('the owner’s new work')
        await writeFile(join(S, 'theirs.txt'), 'and more of it')
        for (const evenIfChanged of [false, true]) {
          const { isError, text } = await executeEmployeeFileUndo(bench.runtime, {
            sessionId: 'chat-alice',
            turnId: bench.turnId(),
            botId: 'alice',
            rawPath: join(S, 'theirs.txt'),
            launchDirectory: bench.homes.alice,
            writableAllowedDirs: [S],
            evenIfChanged
          })
          expect(isError).toBe(true)
          expect(text).toContain('so it stays')
        }
        expect((await bringBack('theirs.txt')).isError).toBe(true)
        expect(await read('theirs.txt')).toBe('and more of it')
      }
    )

    it('leaves deleted what the owner deleted, also when they made it anew', async () => {
      const ended = await start(slow('theirs.txt'))
      await whileItRuns()
      await rm(join(S, 'theirs.txt'))
      expect(await ended()).toContain('is gone since this command started')
      await bench.run(engine, 'ls')
      expect(existsSync(join(S, 'theirs.txt'))).toBe(false)
      await writeFile(join(S, 'theirs.txt'), 'made anew')
      expect((await bringBack('theirs.txt')).isError).toBe(true)
      expect(await read('theirs.txt')).toBe('made anew')
    })

    it.each(['theirs.txt', 'nothing'])(
      'says nothing about what a colleague’s own tools did meanwhile, naming %s',
      async (named) => {
        const ended = await start(slow(named))
        await whileItRuns()
        await bench.tool(
          'Pelago Direct',
          'edit_file',
          { path: join(S, 'theirs.txt'), old_text: 'bob', new_text: 'bob again' },
          'bob'
        )
        expect(await ended()).not.toContain('[Pelago]')
        expect(await read('theirs.txt')).toBe('bob again')
      }
    )

    it('goes through the folder without naming a file, and says where no copy was saved', async () => {
      await writeFile(join(S, 'big.bin'), Buffer.alloc(3 * 1024 * 1024))
      const text = await script("import glob\nfor f in glob.glob('S/*'): open(f,'w').write('x')")
      expect(text).toContain('"theirs.txt" in the shared folder (the work of Bob)')
      expect(text).toContain('"found.txt" in the shared folder (not your own)')
      expect(text).toContain('no copy was saved: "big.bin"')
      const record = () =>
        bench.store
          .listAudits(50)
          .map(({ afterJson }) => afterJson)
          .join('\n')
      await expect.poll(record).toContain('changedWithoutCopy')
      expect(await bringBack('found.txt')).toMatchObject({ isError: false })
      expect(await read('found.txt')).toBe('nobody knows')
    })

    it('changes its own file as its own, unless it ran so long that somebody else may have', async () => {
      await bench.run(engine, `cp mine.txt "${S}/own.txt"`)
      await recorded('own.txt', 'exec.file_write')
      bench.nextTurn()
      expect(await script("open('S/own.txt','w').write('newer')")).not.toContain('[Pelago]')
      await expect.poll(() => bench.store.listFileAudits(20, 'own.txt').length).toBe(2)
      expect((await undo('own.txt')).isError).toBe(false)
      expect(await read('own.txt')).toBe('alice mine.txt')

      bench.nextTurn()
      const ended = await start(slow('own.txt'))
      await whileItRuns()
      await writeFile(join(S, 'own.txt'), 'the owner’s correction')
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
      const text = await ended()
      clock.mockRestore()
      expect(text).toContain('"own.txt" in the shared folder (your own) has changed')
      expect((await bench.run(engine, `cp a.txt "${S}/own.txt"`)).ran).toBe(false)
      bench.setAnswer('rejected')
      expect((await bench.run(engine, `rm "${S}/own.txt"`)).ran).toBe(false)
      expect(await read('own.txt')).toBe('the owner’s correction')
    })

    it('counts as the owner’s wish where they asked for it', async () => {
      bench.handOut(`Replace ${S}/theirs.txt with the new version.`)
      expect(await script("open('S/theirs.txt','w').write('asked for')")).not.toContain('[Pelago]')
      expect(await read('theirs.txt')).toBe('asked for')
    })
  })

  it('refuses a folder in which one file would replace a colleague\u2019s', async () => {
    await mkdir(join(bench.homes.alice, 'set'))
    await mkdir(join(S, 'set'))
    await writeFile(join(bench.homes.alice, 'set', 'plan.txt'), 'alice')
    await bench.tool(
      'Pelago Direct',
      'write_file',
      { path: join(S, 'set', 'plan.txt'), content: 'somebody' },
      'bob'
    )
    const { ran, text } = await bench.run(engine, `cp -r set "${S}"`)
    expect(ran).toBe(false)
    expect(text).toContain('plan-2.txt')
    expect(await read('set/plan.txt')).toBe('somebody')
  })

  // A version an undo brought back was not known as its maker's any more, and the deletion waited 15 minutes for the owner.
  it('deletes its own file without asking also after undos of its own', async () => {
    const draft = `${S}/draft.txt`
    for (const content of ['one', 'two']) {
      await bench.tool('Pelago Direct', 'write_file', { path: draft, content })
    }
    expect((await undo('draft.txt', true)).isError).toBe(false)
    expect(await read('draft.txt')).toBe('one')
    await bench.run(engine, `rm -f "${draft}"`)
    expect(existsSync(draft)).toBe(false)
    expect(bench.sheets).toEqual([])
  })

  it('still asks for it once a colleague changed it', async () => {
    const draft = `${S}/draft.txt`
    await bench.tool('Pelago Direct', 'write_file', { path: draft, content: 'one' })
    await bench.run(engine, `echo more >> "${draft}"`, 'bob')
    await recorded('draft.txt', 'exec.file_write')
    bench.nextTurn()
    await bench.run(engine, `rm "${draft}"`)
    expect(bench.sheets).toHaveLength(1)
  })

  it('changes, renames and deletes its own file without asking, and each can be undone', async () => {
    await bench.run(engine, `cp mine.txt "${S}/own.txt"`)
    await recorded('own.txt', 'exec.file_write')

    // An undo takes back what one turn did to a file.
    bench.nextTurn()
    expect((await bench.run(engine, `cp -f a.txt "${S}/own.txt"`)).ran).toBe(true)
    await expect.poll(() => bench.store.listFileAudits(20, 'own.txt').length).toBe(2)
    expect(await read('own.txt')).toBe('alice a.txt')
    expect((await undo('own.txt')).isError).toBe(false)
    expect(await read('own.txt')).toBe('alice mine.txt')

    expect((await bench.run(engine, `mv "${S}/own.txt" "${S}/final.txt"`)).ran).toBe(true)
    await recorded('final.txt', 'exec.file_write')

    bench.nextTurn()
    expect((await bench.run(engine, `rm "${S}/final.txt"`)).ran).toBe(true)
    await recorded('final.txt', 'exec.file_delete')
    expect(existsSync(join(S, 'final.txt'))).toBe(false)
    expect((await undo('final.txt')).isError).toBe(false)
    expect(await read('final.txt')).toBe('alice mine.txt')

    expect(await bench.tool(engine, 'delete_file', { path: join(S, 'final.txt') })).toMatchObject({
      ran: true
    })
    expect(bench.sheets).toEqual([])
  })

  it('asks once for a whole command that takes away others\u2019 files, and names them with their authors', async () => {
    await bench.run(engine, `cp mine.txt "${S}/own.txt"`)
    await recorded('own.txt', 'exec.file_write')
    bench.setAnswer('rejected')
    for (const command of [
      `rm "${S}/theirs.txt" "${S}/found.txt" "${S}/own.txt"`,
      `rm "${S}/theirs.txt"; rm "${S}/found.txt"`,
      `mv "${S}/theirs.txt" "${S}/found.txt" .`
    ]) {
      bench.sheets.length = 0
      expect((await bench.run(engine, command)).ran, command).toBe(false)
      expect(bench.sheets, command).toHaveLength(1)
      expect(bench.sheets[0]).toMatchObject({
        boundary: 'lasting_delete',
        boundaryTarget: 'theirs.txt (Bob), found.txt'
      })
    }
    expect(await read('theirs.txt')).toBe('bob')
  })

  it('no longer counts a file as its own once somebody else changed it, or when it only touched it up', async () => {
    await bench.run(engine, `cp mine.txt "${S}/own.txt"`)
    await recorded('own.txt', 'exec.file_write')
    await writeFile(join(S, 'own.txt'), 'edited outside')
    await bench.tool('Pelago Direct', 'edit_file', {
      path: join(S, 'theirs.txt'),
      old_text: 'bob',
      new_text: 'bob!'
    })
    bench.setAnswer('rejected')
    for (const name of ['own.txt', 'theirs.txt']) {
      expect((await bench.run(engine, `rm "${S}/${name}"`)).ran, name).toBe(false)
    }
    expect(bench.sheets).toHaveLength(2)
  })

  it('keeps asking about its own files in strict mode', async () => {
    await bench.run(engine, `cp mine.txt "${S}/own.txt"`)
    await recorded('own.txt', 'exec.file_write')
    bench.setPolicy('approval')
    bench.setAnswer('rejected')
    expect((await bench.run(engine, `rm "${S}/own.txt"`)).ran).toBe(false)
    expect(bench.sheets).toHaveLength(1)
  })
})
