// A file in the owner's personal skill folders, asked for by its path: where Pelago is asked, each engine gets the
// answer Pelago Direct gives. Not every read is asked about: Codex reads inside its sandbox without a question, and agy
// (1.6.7) does in `~/.gemini/config/skills` and `~/.gemini/antigravity-cli/skills`.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
  bench.setApprove(false)
})
afterAll(() => bench.dispose())

const FOLDERS = ['.agents/skills', '.claude/skills', '.codex/skills', '.gemini/config/skills', '.gemini/skills']

async function askAll(folder: string): Promise<Record<string, Outcome>> {
  const path = join(bench.root, folder, 'diary', 'SKILL.md')
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, 'personal')
  const cat = `cat "${path}"`
  const codex = (command: string) =>
    bench.askCodex(
      { type: 'commandExecution', status: 'inProgress' },
      {
        method: 'item/commandExecution/requestApproval',
        params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
      }
    )
  return {
    direct: await bench.askDirect('read_file', { path }),
    directCommand: await bench.askDirect('run_shell', { command: cat }),
    antigravity: await bench.askAcp({ kind: 'read', name: 'read_file', rawInput: { Path: path } }),
    antigravityCommand: await bench.askAcp({
      kind: 'execute',
      title: cat,
      rawInput: { CommandLine: cat, WaitMsBeforeAsync: 10_000 }
    }),
    codexCommand: await codex(cat)
  }
}

it.each(FOLDERS)('no engine reads %s without the owner', async (folder) => {
  const before = bench.sheets.length
  const out = await askAll(folder)
  // Each request went to the owner, who said no.
  expect(new Set(Object.values(out))).toEqual(new Set(['refused']))
  expect(bench.sheets.length - before).toBe(Object.keys(out).length)
})
