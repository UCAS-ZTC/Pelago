// The guard that keeps tests out of the real home must know the new folders before any test uses them.
import { mkdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { takeRealAgentHomeWriteViolations } from '../../../config/scripts/test-runtime/environment/vitest-real-agent-home-write-guard'

const home = userInfo().homedir

it.each([
  ['.orca'],
  ['.pelago'],
  ['AppData', 'Roaming', 'Orca'],
  ['AppData', 'Roaming', 'Pelago'],
  ['.config', 'Pelago'],
  ['Library', 'Application Support', 'Pelago']
])('refuses a write below %s %s %s in the real home', async (...folder) => {
  // Without the guard this would fail too, but on a missing parent and not with the guard's words.
  const target = join(home, ...folder, 'guard-self-test', 'x')
  expect(() => mkdirSync(target)).toThrow('vitest real-agent-home guard')
  await expect(mkdir(target)).rejects.toThrow('vitest real-agent-home guard')
  expect(takeRealAgentHomeWriteViolations()).toHaveLength(2)
})
