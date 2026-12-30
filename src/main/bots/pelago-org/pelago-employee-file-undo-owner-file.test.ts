// "Undo that" about a file in the owner's own folder: the very file they named comes back, and no other can be reached.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inspectEmployeeToolCommandFiles } from '../../pelago-direct/pelago-direct-engine-commands'
import {
  createUndoTestHarness,
  runDirectTool,
  type UndoTestHarness
} from './pelago-employee-file-undo-test-harness'

let h: UndoTestHarness
beforeEach(async () => {
  h = await createUndoTestHarness()
})
afterEach(() => h.dispose())

describe('a file the owner named, undone', () => {
  it('comes back byte for byte, one step at a time, without a sheet', async () => {
    const file = join(h.outsideDir, '\u62a5\u4ef7 1.md')
    const original = Buffer.from('\ufeffprice 100\r\n', 'utf8')
    await writeFile(file, original)
    const runtime = h.makeRuntime()
    const at = (turnId: string, more = {}) =>
      h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, {
        turnId,
        externalWriteScope: { ownerNamedFiles: [file] },
        readonlyAllowedFiles: [file],
        ...more
      })
    expect((await runDirectTool(at('t1'), 'write_file', { path: file, content: 'price 150' })).isError).toBe(false)
    expect((await runDirectTool(at('t2'), 'write_file', { path: file, content: 'price 200' })).isError).toBe(false)

    const undone = await runDirectTool(at('t3', { invokedViaEmployeeCli: true }), 'undo_file_change', { path: file })
    expect(undone).toMatchObject({ isError: false })
    expect(await readFile(file, 'utf8')).toBe('price 150')
    await runDirectTool(at('t4'), 'undo_file_change', { path: file })
    expect(await readFile(file)).toEqual(original)
    expect(h.getApprovalCount()).toBe(0)
  })

  it('takes a new file out of the folder the owner named, and puts it back when asked', async () => {
    const file = join(h.outsideDir, 'plan.md')
    const runtime = h.makeRuntime()
    const ctx = (turnId: string) =>
      h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, {
        turnId,
        externalWriteScope: { ownerNamedDirs: [h.outsideDir] }
      })
    await runDirectTool(ctx('t1'), 'write_file', { path: file, content: 'plan' })
    expect(await readFile(file, 'utf8')).toBe('plan')
    await runDirectTool(ctx('t2'), 'undo_file_change', { path: file })
    await expect(readFile(file)).rejects.toThrow(/ENOENT/)
    await runDirectTool(ctx('t3'), 'undo_file_change', { path: file, redo: true })
    expect(await readFile(file, 'utf8')).toBe('plan')
  })

  it("reaches nothing this employee did not change in this chat, and no protected place", async () => {
    const file = join(h.outsideDir, 'mine.md')
    await writeFile(file, 'before')
    const runtime = h.makeRuntime()
    const scope = { externalWriteScope: { ownerNamedFiles: [file] }, readonlyAllowedFiles: [file] }
    await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, scope), 'write_file', { path: file, content: 'after' })

    const others = [
      h.makeDirectCtx(runtime, h.bots[1]!, h.homeB, scope),
      h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { ...scope, sessionId: 'chat-bot-a-2' })
    ]
    for (const ctx of others) {
      expect((await runDirectTool(ctx, 'undo_file_change', { path: file })).isError).toBe(true)
    }
    const untouched = join(h.outsideDir, 'untouched.md')
    await writeFile(untouched, 'x')
    await mkdir(join(h.outsideDir, '.git'), { recursive: true })
    await writeFile(join(h.outsideDir, '.git', 'config'), 'x')
    for (const path of [untouched, join(h.outsideDir, '.git', 'config'), join(h.homeB, 'SOUL.md')]) {
      expect((await runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, scope), 'undo_file_change', { path })).isError).toBe(true)
    }
    expect(await readFile(file, 'utf8')).toBe('after')
    await rm(join(h.outsideDir, '.git'), { recursive: true })
  })
})

describe('the command another engine uses for it', () => {
  it.each<[string, boolean]>([
    ['pelago bot doc undo --file "D:/desk/prices.xlsx"', true],
    ['pelago bot doc undo --file "D:/desk/prices.xlsx" --redo', true],
    ['pelago bot doc undo --file "C:/Windows/system.ini"', false],
    ['pelago bot doc undo --file "D:/desk/.git/config"', false],
    ['pelago bot doc undo --file "D:/work/.orca/bots/bot-9/notes.md"', false]
  ])('%s', (command, isAllowed) => {
    const scope = { launchDirectory: 'D:/work/.orca/bots/bot-1', actsForOwner: true }
    expect(inspectEmployeeToolCommandFiles(command, scope)?.ok).toBe(isAllowed)
  })
})
