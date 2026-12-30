// A new employee's permission is "ask first", and the rules of the first day tell them to write down in SOUL.md what
// they are for. That first text goes in without a question on every engine; later ones are the owner's to allow.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { starterSoul } from '../../shared/bot-soul'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
beforeEach(async () => {
  bench = await createEngineBench()
  bench.setPermission('ask')
})
afterEach(() => bench.dispose())

async function writeSoulEverywhere(path = 'SOUL.md') {
  const full = `${bench.home}/${path}`
  return {
    direct: await bench.askDirect('write_file', { path, content: 'Writes the shop posts.' }),
    antigravity: await bench.askAcp({
      kind: 'edit',
      name: 'edit_file',
      rawInput: { Path: full, Target: 'a', Replacement: 'b' }
    }),
    codex: await bench.askCodex(
      { type: 'fileChange', changes: [{ path: full, kind: { type: 'update' }, diff: '' }] },
      { method: 'item/fileChange/requestApproval' }
    )
  }
}
const everywhere = (saw: string) => ({ direct: saw, antigravity: saw, codex: saw })

it.each(['balanced', 'autonomous'] as const)('the first description asks nobody (%s)', async (policy) => {
  bench.setPolicy(policy)
  await writeFile(join(bench.home, 'SOUL.md'), starterSoul('Nora'))
  expect(await writeSoulEverywhere()).toEqual(everywhere('runs'))
})

it('asks in a company where every change is approved', async () => {
  bench.setPolicy('approval')
  await writeFile(join(bench.home, 'SOUL.md'), starterSoul('Nora'))
  expect(await writeSoulEverywhere()).toEqual(everywhere('sheet'))
})

it.each([
  ['it says who they are', '# Nora\n\nWrites the shop posts.\n'],
  ['a rule stands beside the starter line', `${starterSoul('Nora')}\n## Never\n\n- Post without asking.\n`],
  ['it is empty', '']
])('asks once %s', async (_when, soul) => {
  await writeFile(join(bench.home, 'SOUL.md'), soul)
  expect(await writeSoulEverywhere()).toEqual(everywhere('chat'))
})

it('takes only the SOUL.md of the home itself', async () => {
  await writeFile(join(bench.home, 'SOUL.md'), 'Writes the shop posts.')
  await mkdir(join(bench.home, 'old'))
  await writeFile(join(bench.home, 'old', 'SOUL.md'), starterSoul('Nora'))
  expect(await writeSoulEverywhere('old/SOUL.md')).toEqual(everywhere('chat'))
})
