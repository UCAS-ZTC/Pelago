import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { parseNulNumstat, runGitSafe } from './pelago-code-delivery-git'

let repo: string
const systemSettings = process.env.GIT_CONFIG_SYSTEM
const git = (...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=qa', '-c', 'user.email=qa@example.invalid', ...args], { cwd: repo })
}
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'pelago-delivery-eol-'))
})
afterEach(async () => {
  if (systemSettings === undefined) {
    delete process.env.GIT_CONFIG_SYSTEM
  } else {
    process.env.GIT_CONFIG_SYSTEM = systemSettings
  }
  await rm(repo, { recursive: true, force: true })
})

it('counts the changed line of a Windows checkout, not every line of its file', async () => {
  git('init', '-q')
  await writeFile(join(repo, 'a.js'), 'one\ntwo\nthree\n')
  git('add', '-A')
  git('-c', 'core.autocrlf=false', 'commit', '-q', '-m', 'first')
  // Where Git for Windows keeps it.
  const system = join(repo, '.git', 'system-settings')
  await writeFile(system, '[core]\n\tautocrlf = true\n')
  process.env.GIT_CONFIG_SYSTEM = system
  await writeFile(join(repo, 'a.js'), 'one\r\nTWO\r\nthree\r\n')
  const counted = parseNulNumstat((await runGitSafe(repo, ['diff', '-z', '--numstat', 'HEAD', '--']))!)
  expect([...counted.values()]).toEqual([{ added: 1, removed: 1 }])
})
