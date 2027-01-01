// Real-SQLite & real-file tests (Part 1): batch undo, --steps, --list, redo, create/delete,
// real Office files (docx/xlsx/pptx), PNG image, 12 MB binary, and external/chat/employee conflicts.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildDocxFromMarkdown } from '../../pelago-office-files/pelago-docx-writer'
import { buildXlsxFromSheets } from '../../pelago-office-files/pelago-xlsx-writer'
import { buildRealPowerPointFixture } from '../../pelago-presentations/pelago-pptx-edit-fixtures'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import { executeEmployeeFileUndo } from './pelago-employee-file-undo'
import {
  createUndoTestHarness,
  fileExists,
  runDirectTool,
  sha256,
  type UndoTestHarness
} from './pelago-employee-file-undo-test-harness'

let h: UndoTestHarness

beforeEach(async () => {
  h = await createUndoTestHarness()
})

afterEach(async () => {
  await h.dispose()
})

describe('Core batch, steps, list, create/delete, and redo semantics', () => {
  it('1. undoes 3 edits made during one owner message in a single default undo call (byte-identical BOM)', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'draft.txt')
    const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('v0 original\r\n', 'utf8')])
    await writeFile(filePath, original)

    const turn1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    expect((await runDirectTool(turn1, 'write_file', { path: 'draft.txt', content: 'v1' })).isError).toBe(false)
    expect((await runDirectTool(turn1, 'write_file', { path: 'draft.txt', content: 'v2' })).isError).toBe(false)
    expect((await runDirectTool(turn1, 'write_file', { path: 'draft.txt', content: 'v3' })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v3')

    const turn2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    const res = await runDirectTool(turn2, 'undo_file_change', { path: 'draft.txt' })
    expect(res.isError).toBe(false)
    expect(res.text).toMatch(/Restored/i)
    expect((await readFile(filePath)).equals(original)).toBe(true)
    expect(h.getApprovalCount()).toBe(0)
  })

  it('2. default undo reverts only the most recent owner-message batch, leaving earlier turns intact', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'multi-turn.txt')
    await writeFile(filePath, 'v0', 'utf8')

    const turn1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(turn1, 'write_file', { path: 'multi-turn.txt', content: 'v1' })

    const turn2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    await runDirectTool(turn2, 'write_file', { path: 'multi-turn.txt', content: 'v2a' })
    await runDirectTool(turn2, 'write_file', { path: 'multi-turn.txt', content: 'v2b' })

    const turn3 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-3' })
    const res = await runDirectTool(turn3, 'undo_file_change', { path: 'multi-turn.txt' })
    expect(res.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v1')
  })

  it('3. steps=1 reverts only the last edit out of 3 in one turn, and steps=2 steps back past the undo', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'steps.txt')
    await writeFile(filePath, 'v0', 'utf8')
    const turn1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(turn1, 'write_file', { path: 'steps.txt', content: 'v1' })
    await runDirectTool(turn1, 'write_file', { path: 'steps.txt', content: 'v2' })
    await runDirectTool(turn1, 'write_file', { path: 'steps.txt', content: 'v3' })

    const turn2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(turn2, 'undo_file_change', { path: 'steps.txt', steps: 1 })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v2')

    const turn3 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-3' })
    const listRes = await runDirectTool(turn3, 'undo_file_change', { path: 'steps.txt', list: true })
    expect(listRes.isError).toBe(false)
    expect(listRes.text).toContain('Nora')
    expect((await runDirectTool(turn3, 'undo_file_change', { path: 'steps.txt', steps: 2 })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v1')
  })

  it('4. rejects steps larger than available history or invalid steps (<1)', async () => {
    const runtime = h.makeRuntime()
    await writeFile(join(h.homeA, 'short.txt'), 'v0', 'utf8')
    const ctx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(ctx, 'write_file', { path: 'short.txt', content: 'v1' })

    const tooMany = await runDirectTool(ctx, 'undo_file_change', { path: 'short.txt', steps: 5 })
    expect(tooMany.isError).toBe(true)
    expect(tooMany.text).toMatch(/1/)

    const zero = await runDirectTool(ctx, 'undo_file_change', { path: 'short.txt', steps: 0 })
    expect(zero.isError).toBe(true)
  })

  it('5. list=true shows time, actor, operation, and size without changing the file on disk', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'listed.txt')
    await writeFile(filePath, 'original text', 'utf8')
    const ctx = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(ctx, 'write_file', { path: 'listed.txt', content: 'updated text content' })

    const res = await runDirectTool(ctx, 'undo_file_change', { path: 'listed.txt', list: true })
    expect(res.isError).toBe(false)
    expect(res.text).toContain('Nora')
    expect(res.text).toMatch(/\d{2}:\d{2}/)
    expect(res.text).toMatch(/B|KB/)
    expect(await readFile(filePath, 'utf8')).toBe('updated text content')
  })

  it('6. redo restores the edited version byte-for-byte, and audit records the undo actor', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'redo.txt')
    await writeFile(filePath, 'version zero', 'utf8')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: 'redo.txt', content: 'version one' })

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'redo.txt' })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('version zero')

    const audits = h.getStore().listFileAudits(10)
    expect(audits[0]?.actorKind).toBe('bot')
    expect(audits[0]?.actorBotId).toBe('bot-a')
    expect(audits[0]?.actorBotName).toBe('Nora')
    expect(JSON.parse(audits[0]!.afterJson!).isUndo).toBe(true)

    const t3 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-3' })
    expect((await runDirectTool(t3, 'undo_file_change', { path: 'redo.txt', redo: true })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('version one')
  })

  it('6b. undo said again goes one step further back, and says when nothing earlier is left', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'steps_100%.txt')
    await writeFile(filePath, 'version zero', 'utf8')
    const at = (turnId: string) => h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId })
    await runDirectTool(at('turn-1'), 'write_file', { path: 'steps_100%.txt', content: 'version one' })
    await runDirectTool(at('turn-2'), 'write_file', { path: 'steps_100%.txt', content: 'version two' })
    const undo = (turnId: string, args = {}) =>
      runDirectTool(at(turnId), 'undo_file_change', { path: 'steps_100%.txt', ...args })

    expect((await undo('turn-3', { redo: true })).text).toContain('Nothing was undone')
    await undo('turn-4')
    expect(await readFile(filePath, 'utf8')).toBe('version one')
    expect((await undo('turn-5')).text).toContain('undid 1 change;')
    expect(await readFile(filePath, 'utf8')).toBe('version zero')
    const nothingLeft = await undo('turn-6')
    expect(nothingLeft.isError).toBe(true)
    expect(nothingLeft.text).toContain('no earlier changes')
    expect(await readFile(filePath, 'utf8')).toBe('version zero')
    expect((await undo('turn-7', { redo: true })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('version one')
  })

  it('6c. within the turn that made the changes it goes back one at a time, and the next turn takes back the batch', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'same-turn.txt')
    const at = (turnId: string) => h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId })
    const write = (turnId: string, content: string) =>
      runDirectTool(at(turnId), 'write_file', { path: 'same-turn.txt', content })
    const undo = (turnId: string, args = {}) =>
      runDirectTool(at(turnId), 'undo_file_change', { path: 'same-turn.txt', ...args })
    await write('turn-1', 'version one')
    await write('turn-1', 'version two')

    const listed = (await undo('turn-1', { list: true })).text.split('\n').filter((line) => line.includes('[latest batch]'))
    expect(listed).toHaveLength(1)
    const back = await undo('turn-1')
    expect(back.text).toContain('undid 1 change;')
    expect(back.text).toContain('Earlier changes of this same turn stay (1)')
    expect(await readFile(filePath, 'utf8')).toBe('version one')
    expect((await undo('turn-1', { redo: true })).text).not.toContain('Earlier changes of this same turn')
    expect(await readFile(filePath, 'utf8')).toBe('version two')
    await undo('turn-1')
    expect(await readFile(filePath, 'utf8')).toBe('version one')
    expect((await undo('turn-1')).text).not.toContain('Earlier changes of this same turn')
    expect(await fileExists(filePath)).toBe(false)

    await write('turn-2', 'version one')
    await write('turn-2', 'version two')
    expect((await undo('turn-3')).text).toContain('undid 2 changes')
    expect(await fileExists(filePath)).toBe(false)
  })

  it('6d. undo, bring back, undo again: one step back each time, several levels deep, and no version gets lost', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'levels.txt')
    await writeFile(filePath, 'v0', 'utf8')
    let turn = 0
    const run = (tool: string, args: Record<string, unknown>) =>
      runDirectTool(h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: `turn-${(turn += 1)}` }), tool, { path: 'levels.txt', ...args })
    for (const content of ['v1', 'v2', 'v3']) {
      await run('write_file', { content })
    }
    const walk: [Record<string, unknown>, string][] = [
      [{}, 'v2'], [{ redo: true }, 'v3'], [{}, 'v2'], [{}, 'v1'], [{ redo: true }, 'v2'], [{ redo: true }, 'v3'],
      [{ steps: 2 }, 'v1'], [{ redo: true }, 'v3'], [{}, 'v2'], [{}, 'v1'], [{}, 'v0'], [{ redo: true }, 'v1']
    ]
    for (const [index, [args, expected]] of walk.entries()) {
      const answer = await run('undo_file_change', args)
      expect(answer.isError, `${index}: ${answer.text}`).toBe(false)
      expect(`${index} ${await readFile(filePath, 'utf8')}`).toBe(`${index} ${expected}`)
    }
  })

  it('7. create -> undo deletes the newly created file, and redo recreates it', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'brand-new.txt')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: 'brand-new.txt', content: 'hello new world' })
    expect(await fileExists(filePath)).toBe(true)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    const res = await runDirectTool(t2, 'undo_file_change', { path: 'brand-new.txt' })
    expect(res.isError).toBe(false)
    expect(await fileExists(filePath)).toBe(false)

    const t3 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-3' })
    expect((await runDirectTool(t3, 'undo_file_change', { path: 'brand-new.txt', redo: true })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('hello new world')
  })

  it('8. delete -> undo puts the exact deleted file back on disk', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'gone.txt')
    const original = Buffer.from('important content\nline 2\n', 'utf8')
    await writeFile(filePath, original)

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    expect((await runDirectTool(t1, 'delete_file', { path: 'gone.txt' })).isError).toBe(false)
    expect(await fileExists(filePath)).toBe(false)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'gone.txt' })).isError).toBe(false)
    expect((await readFile(filePath)).equals(original)).toBe(true)
  })
})

describe('Real Office files (docx/xlsx/pptx), images, and 12 MB binary files', () => {
  it('9. restores a real .docx file byte-for-byte after edit_document', async () => {
    const runtime = h.makeRuntime()
    const docxPath = join(h.homeA, 'proposal.docx')
    const built = buildDocxFromMarkdown('# Q4 Proposal\n\nOriginal paragraph here.\n')
    await writeFile(docxPath, built.bytes)
    const origSha = sha256(built.bytes)

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    const edited = await runDirectTool(t1, 'edit_document', {
      path: 'proposal.docx',
      changes: [{ replace: 'Original paragraph here.', with: 'Changed paragraph!' }]
    })
    expect(edited.isError).toBe(false)
    expect(edited.text).toContain('undo_file_change')
    expect(sha256(await readFile(docxPath))).not.toBe(origSha)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'proposal.docx' })).isError).toBe(false)
    const restored = await readFile(docxPath)
    expect(sha256(restored)).toBe(origSha)
    expect(restored.equals(built.bytes)).toBe(true)
  })

  it('10. restores a real .xlsx workbook byte-for-byte after edit_spreadsheet', async () => {
    const runtime = h.makeRuntime()
    const xlsxPath = join(h.homeA, 'budget.xlsx')
    const built = buildXlsxFromSheets([
      { name: 'Summary', rows: [['Item', 'Cost'], ['Hosting', 1200], ['Total', '=SUM(B2:B2)']] }
    ])
    await writeFile(xlsxPath, built.bytes)
    const origSha = sha256(built.bytes)

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    const edited = await runDirectTool(t1, 'edit_spreadsheet', {
      path: 'budget.xlsx',
      changes: [{ cell: 'B2', value: 9999 }]
    })
    expect(edited.isError).toBe(false)
    expect(edited.text).toContain('undo_file_change')
    expect(sha256(await readFile(xlsxPath))).not.toBe(origSha)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'budget.xlsx' })).isError).toBe(false)
    const restored = await readFile(xlsxPath)
    expect(sha256(restored)).toBe(origSha)
    expect(restored.equals(built.bytes)).toBe(true)
  })

  it('11. restores a real .pptx deck byte-for-byte after edit_presentation', async () => {
    const runtime = h.makeRuntime()
    const pptxPath = join(h.homeA, 'deck.pptx')
    const origBuf = buildRealPowerPointFixture()
    await writeFile(pptxPath, origBuf)
    const origSha = sha256(origBuf)

    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    const edited = await runDirectTool(t1, 'edit_presentation', {
      path: 'deck.pptx',
      changes: [{ slide: 1, set_title: 'Wrong Title' }]
    })
    expect(edited.isError).toBe(false)
    expect(edited.text).toContain('undo_file_change')
    expect(sha256(await readFile(pptxPath))).not.toBe(origSha)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'deck.pptx' })).isError).toBe(false)
    const restored = await readFile(pptxPath)
    expect(sha256(restored)).toBe(origSha)
    expect(restored.equals(origBuf)).toBe(true)
  })

  it('12. restores a PNG image byte-for-byte after deletion', async () => {
    const runtime = h.makeRuntime()
    const imgPath = join(h.homeA, 'logo.png')
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
    ])
    await writeFile(imgPath, pngBytes)
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    expect((await runDirectTool(t1, 'delete_file', { path: 'logo.png' })).isError).toBe(false)
    expect(await fileExists(imgPath)).toBe(false)

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    expect((await runDirectTool(t2, 'undo_file_change', { path: 'logo.png' })).isError).toBe(false)
    expect((await readFile(imgPath)).equals(pngBytes)).toBe(true)
  })

  it('13. restores a 12 MB binary file byte-for-byte from content-addressed blob snapshot', async () => {
    const runtime = h.makeRuntime()
    const bigPath = join(h.homeA, 'large-dataset.bin')
    const size = 12 * 1024 * 1024
    const original = Buffer.alloc(size)
    for (let i = 0; i < size; i += 4096) {
      original.writeUInt32LE((i * 2654435761) >>> 0, i)
    }
    await writeFile(bigPath, original)
    const origSha = sha256(original)

    const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
    const before = await bridge.capturePreFileSnapshot({
      absPath: bigPath,
      displayPath: 'large-dataset.bin',
      isExternalSharedMutation: false,
      isBotHomeSession: true
    })
    expect(before?.blobId).toBe(origSha)
    await writeFile(bigPath, Buffer.from('tiny replacement'))
    await bridge.recordFileAudit({
      sessionId: 'chat-bot-a-1',
      turnId: 'turn-big-1',
      botId: 'bot-a',
      action: 'exec.file_write',
      op: 'overwrite',
      absPath: bigPath,
      displayPath: 'large-dataset.bin',
      before
    })

    const res = await executeEmployeeFileUndo(runtime, {
      sessionId: 'chat-bot-a-1',
      turnId: 'turn-big-2',
      botId: 'bot-a',
      rawPath: 'large-dataset.bin',
      launchDirectory: h.homeA,
      writableAllowedDirs: [h.sharedDir, h.deptDir]
    })
    expect(res.isError).toBe(false)
    const restored = await readFile(bigPath)
    expect(restored.byteLength).toBe(size)
    expect(sha256(restored)).toBe(origSha)
  })
})

describe('Conflict detection (owner, other chat, other employee) & even_if_changed', () => {
  it('14. refuses to overwrite when owner manually edited the file afterward, then restores + backs up with even_if_changed=true', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'report.txt')
    await writeFile(filePath, 'v0 original', 'utf8')
    const t1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-1' })
    await runDirectTool(t1, 'write_file', { path: 'report.txt', content: 'v1 bot' })

    await writeFile(filePath, 'v2 owner manual edit', 'utf8')

    const t2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-2' })
    const blocked = await runDirectTool(t2, 'undo_file_change', { path: 'report.txt' })
    expect(blocked.isError).toBe(true)
    expect(blocked.text).toMatch(/even_if_changed|changed/i)
    expect(await readFile(filePath, 'utf8')).toBe('v2 owner manual edit')

    const forced = await runDirectTool(t2, 'undo_file_change', { path: 'report.txt', even_if_changed: true })
    expect(forced.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v0 original')

    const t3 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 'turn-3' })
    expect((await runDirectTool(t3, 'undo_file_change', { path: 'report.txt', redo: true })).isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v2 owner manual edit')
  })

  it('15. refuses silently overwriting changes made in another chat of the same employee', async () => {
    const runtime = h.makeRuntime()
    const filePath = join(h.homeA, 'shared-note.txt')
    await writeFile(filePath, 'v0', 'utf8')

    const chat1 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { sessionId: 'chat-bot-a-1', turnId: 't1' })
    await runDirectTool(chat1, 'write_file', { path: 'shared-note.txt', content: 'v1 from chat 1' })

    const chat2 = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { sessionId: 'chat-bot-a-2', turnId: 't2' })
    await runDirectTool(chat2, 'write_file', { path: 'shared-note.txt', content: 'v2 from chat 2' })

    const chat1Undo = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { sessionId: 'chat-bot-a-1', turnId: 't3' })
    const blocked = await runDirectTool(chat1Undo, 'undo_file_change', { path: 'shared-note.txt' })
    expect(blocked.isError).toBe(true)
    expect(blocked.text).toMatch(/another chat/i)
    expect(await readFile(filePath, 'utf8')).toBe('v2 from chat 2')

    const forced = await runDirectTool(chat1Undo, 'undo_file_change', {
      path: 'shared-note.txt',
      even_if_changed: true
    })
    expect(forced.isError).toBe(false)
    expect(await readFile(filePath, 'utf8')).toBe('v0')
  })

  it('16. refuses silently overwriting changes made by another employee on a shared file, naming who changed it', async () => {
    const runtime = h.makeRuntime()
    const sharedFile = join(h.sharedDir, 'team-plan.txt')
    await writeFile(sharedFile, 'v0 baseline', 'utf8')

    const ctxA = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't1' })
    await runDirectTool(ctxA, 'edit_file', { path: sharedFile, old_text: 'v0 baseline', new_text: 'v1 Nora' })

    const ctxB = h.makeDirectCtx(runtime, h.bots[1]!, h.homeB, { turnId: 't2' })
    await runDirectTool(ctxB, 'edit_file', { path: sharedFile, old_text: 'v1 Nora', new_text: 'v2 Liam' })

    const ctxAUndo = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't3' })
    const blocked = await runDirectTool(ctxAUndo, 'undo_file_change', { path: sharedFile })
    expect(blocked.isError).toBe(true)
    expect(blocked.text).toContain('Liam')
    expect(await readFile(sharedFile, 'utf8')).toBe('v2 Liam')

    const forced = await runDirectTool(ctxAUndo, 'undo_file_change', {
      path: sharedFile,
      even_if_changed: true
    })
    expect(forced.isError).toBe(false)
    expect(await readFile(sharedFile, 'utf8')).toBe('v0 baseline')
  })

  it('17. refuses when another employee edited a file that caller never changed', async () => {
    const runtime = h.makeRuntime()
    const sharedFile = join(h.sharedDir, 'liam-only.txt')
    await writeFile(sharedFile, 'v0', 'utf8')

    const ctxB = h.makeDirectCtx(runtime, h.bots[1]!, h.homeB, { turnId: 't1' })
    await runDirectTool(ctxB, 'edit_file', { path: sharedFile, old_text: 'v0', new_text: 'v1 Liam' })

    const ctxA = h.makeDirectCtx(runtime, h.bots[0]!, h.homeA, { turnId: 't2' })
    const res = await runDirectTool(ctxA, 'undo_file_change', { path: sharedFile, even_if_changed: true })
    expect(res.isError).toBe(true)
    expect(res.text).toContain('Liam')
    expect(await readFile(sharedFile, 'utf8')).toBe('v1 Liam')
  })
})
