// The owner names a file of theirs, the manager hands the work on: the employee works on that very file.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { IssuerSharedFileReadScope } from './pelago-delegation-shared-files'
import { prepareHandedWorkAutoCarry } from './pelago-handed-file-carry'

let root: string
let desk: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-owner-file-')))
  desk = join(root, 'desk')
  await Promise.all(['bots/lead', 'bots/worker', 'desk'].map((dir) => mkdir(join(root, dir), { recursive: true })))
  await writeFile(join(desk, '\u62a5\u4ef7 1.md'), 'prices')
  await writeFile(join(root, 'bots', 'lead', 'draft.md'), 'draft')
})
afterEach(() => rm(root, { recursive: true, force: true }))

const bot = (id: string): Bot => ({ id, name: id, folder: id }) as unknown as Bot

async function plan(passesOnOwnerNamed: boolean, named: IssuerSharedFileReadScope['ownerNamedPlaces']) {
  const file = join(desk, '\u62a5\u4ef7 1.md')
  return prepareHandedWorkAutoCarry({
    fields: { body: `Change "${file}" in place, the facts are in ${join(root, 'bots', 'lead', 'draft.md')}.` },
    issuerBot: bot('lead'),
    issuerSessionId: 'chat-1',
    assigneeBot: bot('worker'),
    botsRoot: join(root, 'bots'),
    bots: [bot('lead'), bot('worker')],
    passesOnOwnerNamed,
    resolveReadScope: async ({ id }, sessionId) => ({
      launchDirectory: join(root, 'bots', id),
      actsForOwner: true,
      ...(id === 'lead' && sessionId ? { readonlyAllowedDirs: [desk], ownerNamedPlaces: named } : {})
    })
  })
}

const names = (found: Awaited<ReturnType<typeof plan>>) => found.sourcesToStage.map((source) => source.sourceName)

describe('a file of the owner in work that is handed on', () => {
  it('stays where it is when the owner named it, or the folder it lies in', async () => {
    for (const named of [
      { dirs: [], files: [join(desk, '\u62a5\u4ef7 1.md')] },
      { dirs: [desk], files: [] }
    ]) {
      const found = await plan(true, named)
      expect(names(found)).toEqual(['draft.md'])
      expect(found.skipped).toEqual([])
      expect(found.applyRewrites([]).body).toContain(join(desk, '\u62a5\u4ef7 1.md'))
    }
  })

  it('comes along as a copy when it was only looked at with a yes, or goes to a colleague by message', async () => {
    expect(names(await plan(true, { dirs: [], files: [] }))).toEqual(['\u62a5\u4ef7 1.md', 'draft.md'])
    expect(names(await plan(false, { dirs: [desk], files: [] }))).toEqual(['\u62a5\u4ef7 1.md', 'draft.md'])
  })
})
