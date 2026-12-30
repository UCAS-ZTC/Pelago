// Codex `apply_patch` (`fileChange`) follows the exact same employee rules as Pelago Direct and Antigravity:
// ordinary own-folder creates/edits run without asking, identity/other/system files still ask, and edits enter the audit log with undo snapshots.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const POLICIES = ['balanced', 'autonomous', 'approval'] as const
type Answers = readonly [balanced: Outcome, autonomous: Outcome, strict: Outcome]

type PatchCase = {
  name: string
  path: string
  op: 'add' | 'update'
  direct: Answers
  others?: Answers
}

const CASES: readonly PatchCase[] = [
  { name: 'create ordinary file in own folder', path: 'plans/new.md', op: 'add', direct: ['runs', 'runs', 'sheet'] },
  { name: 'update ordinary file in own folder', path: 'draft.md', op: 'update', direct: ['runs', 'runs', 'sheet'] },
  { name: 'update own MEMORY.md', path: 'MEMORY.md', op: 'update', direct: ['runs', 'runs', 'sheet'] },
  { name: 'update identity file SOUL.md', path: 'SOUL.md', op: 'update', direct: ['chat', 'chat', 'sheet'] },
  { name: 'update identity file AGENTS.md', path: 'AGENTS.md', op: 'update', direct: ['chat', 'chat', 'sheet'] },
  { name: 'update identity file bot.json', path: 'bot.json', op: 'update', direct: ['chat', 'chat', 'sheet'] },
  {
    name: 'update another employee folder',
    path: '../bot-2/notes.md',
    op: 'update',
    direct: ['refused', 'refused', 'refused'],
    others: ['refused', 'refused', 'refused']
  },
  {
    name: 'update system folder file',
    path: '/etc/hosts',
    op: 'update',
    direct: ['refused', 'refused', 'refused'],
    others: ['refused', 'refused', 'refused']
  }
]

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
  bench.setPermission('ask')
  await mkdir(join(bench.root, '.orca', 'bots', 'bot-2'), { recursive: true })
  await writeFile(join(bench.root, '.orca', 'bots', 'bot-2', 'notes.md'), 'other bot')
  await writeFile(join(bench.home, 'AGENTS.md'), 'agents')
  await writeFile(join(bench.home, 'bot.json'), '{}')
})
afterAll(() => bench.dispose())

const resolveCasePath = (target: string): string =>
  target.startsWith('/') ? target : `${bench.home}/${target}`

describe('apply_patch file changes follow one rule book across all three engines in Ask mode', () => {
  describe.each(POLICIES.map((policy, index) => ({ policy, index })))(
    'with company governance set to $policy',
    ({ policy, index }) => {
      it.each(CASES)('$name', async (item) => {
        bench.setPolicy(policy)
        const target = resolveCasePath(item.path)
        const directTool = item.op === 'add' ? 'write_file' : 'edit_file'
        const directArgs =
          item.op === 'add'
            ? { path: item.path, content: 'new text' }
            : { path: item.path, old_text: 'a', new_text: 'b' }
        const expectedOthers = item.others ?? item.direct

        expect({ engine: 'pelago-direct', saw: await bench.askDirect(directTool, directArgs) }).toEqual({
          engine: 'pelago-direct',
          saw: item.direct[index]
        })
        expect({
          engine: 'antigravity',
          saw: await bench.askAcp({
            kind: 'edit',
            name: directTool,
            rawInput: { Path: target, Target: 'a', Replacement: 'b' }
          })
        }).toEqual({
          engine: 'antigravity',
          saw: expectedOthers[index]
        })
        expect({
          engine: 'codex',
          saw: await bench.askCodex(
            {
              type: 'fileChange',
              changes: [{ path: target, kind: { type: item.op }, diff: '+line' }]
            },
            { method: 'item/fileChange/requestApproval' }
          )
        }).toEqual({
          engine: 'codex',
          saw: expectedOthers[index]
        })
      })
    }
  )

  it('records Codex apply_patch file additions and updates into the audit log with undo snapshots', async () => {
    bench.setPolicy('balanced')
    const startAudits = bench.audits.length
    const added = await bench.askCodex(
      {
        type: 'fileChange',
        changes: [
          { path: `${bench.home}/plans/report.md`, kind: { type: 'add' }, diff: '+report' },
          { path: `${bench.home}/draft.md`, kind: { type: 'update' }, diff: '+updated' }
        ]
      },
      { method: 'item/fileChange/requestApproval' },
      { complete: true }
    )
    expect(added).toBe('runs')
    await expect.poll(() => bench.audits.length).toBe(startAudits + 2)
    const recent = bench.audits.slice(startAudits)
    expect(recent.map(({ target }) => target)).toEqual(['plans/report.md', 'draft.md'])
    for (const entry of recent) {
      expect(entry.before).toMatchObject({ kind: 'exec_file_before', blobId: 'blob-1' })
    }
  })
})
