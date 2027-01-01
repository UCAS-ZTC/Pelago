import { readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PelagoEmployeeTool } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { argsFromFile, runEmployeeTool } from './employee-native-tool-run'

let bench: EngineBench
vi.mock('./employee-tool-context', () => ({
  employeeOfSession: (_runtime: unknown, sessionId: string) =>
    sessionId === 'chat-1' ? { bot: bench.bot, isIsolatedStep: false } : null,
  employeeToolContext: async () => bench.context()
}))
beforeEach(async () => {
  bench = await createEngineBench()
})
afterEach(() => bench.dispose())

const run = (
  tool: PelagoEmployeeTool,
  args: Record<string, unknown>,
  from?: string,
  isDirectCall?: boolean
) =>
  runEmployeeTool(
    { runtime: {}, collab: {}, folderOf: async () => bench.home, readSessionActsForOwner: () => true } as never,
    {
      bot: bench.bot,
      sessionId: 'chat-1',
      permission: 'accept-edits',
      tool,
      args,
      ...(from ? { from } : {}),
      ...(isDirectCall ? { isDirectCall } : {}),
      signal: new AbortController().signal
    }
  )

it('writes a real Word and Excel file, with an undo, and asks for it only in strict mode', async () => {
  await writeFile(join(bench.home, 'draft.md'), '# Plan\n\nText')
  await writeFile(join(bench.home, 'rows.json'), '[{"name":"A","rows":[["a",1],["b","=SUM(B1:B1)"]]}]')
  expect(await run('create_document', { path: 'plan.docx' }, 'draft.md')).toMatchObject({
    isError: false
  })
  expect(await run('create_spreadsheet', { path: 'sales.xlsx' }, 'rows.json')).toMatchObject({
    isError: false,
    text: expect.stringContaining('B2')
  })
  for (const name of ['plan.docx', 'sales.xlsx']) {
    expect((await readFile(join(bench.home, name))).subarray(0, 2).toString()).toBe('PK')
  }
  expect(bench.sheets).toEqual([])
  expect(bench.audits).toHaveLength(2)

  bench.setPolicy('approval')
  bench.setApprove(false)
  expect(await run('create_document', { path: 'second.docx' }, 'draft.md')).toMatchObject({
    isError: true
  })
  expect(bench.sheets).toHaveLength(1)
  await expect(stat(join(bench.home, 'second.docx'))).rejects.toThrow()
})

it('shows a picture to an employee who calls the tool, and tells one with a command how to look at it', async () => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  await writeFile(join(bench.home, 'photo.png'), Buffer.from(png, 'base64'))
  expect(await run('read_file', { path: 'photo.png' })).not.toHaveProperty('images')
  const seen = await run('read_file', { path: 'photo.png' }, undefined, true)
  expect(seen).toMatchObject({ isError: false, images: [{ mediaType: 'image/png' }] })
  expect(seen.text).toContain('photo.png')
})

it('reads the file as the employee may, never a secret or one outside', async () => {
  await symlink(join(bench.root, 'outside.txt'), join(bench.home, 'link.md'))
  for (const from of ['.env', '../../../outside.txt', join(bench.root, 'outside.txt'), 'link.md']) {
    await expect(run('create_document', { path: 'x.docx' }, from), from).rejects.toThrow()
  }
})

it('keeps the web rules of the owner', async () => {
  expect(await run('web_fetch', { url: 'http://127.0.0.1:6768/' })).toMatchObject({ isError: true })
  expect(bench.sheets).toEqual([])
})

it('works in an employee chat only', async () => {
  const other = { ...bench.bot, id: 'bot-2' }
  await expect(
    runEmployeeTool({} as never, {
      bot: other,
      sessionId: 'chat-1',
      permission: 'ask',
      tool: 'vault_list_credentials',
      args: {},
      signal: new AbortController().signal
    })
  ).rejects.toThrow('active employee')
})

it('says what the content of a file means for each tool', () => {
  expect(argsFromFile('web_fetch', ' https://example.com/?a=1&b=2 \nmore')).toEqual({
    url: 'https://example.com/?a=1&b=2'
  })
  expect(argsFromFile('generate_presentation', '{"title":"x"}')).toEqual({ spec: { title: 'x' } })
  expect(argsFromFile('edit_presentation', '[{"slide":1,"set_title":"New"}]')).toEqual({
    changes: [{ slide: 1, set_title: 'New' }]
  })
  expect(argsFromFile('edit_presentation', '{"changes":[{"delete_slide":2}],"save_as":"out.pptx"}')).toEqual({
    changes: [{ delete_slide: 2 }]
  })
  expect(() => argsFromFile('edit_presentation', 'not-json')).toThrow('JSON')
  expect(argsFromFile('edit_document', '[{"replace":"a","with":"b"}]')).toEqual({
    changes: [{ replace: 'a', with: 'b' }]
  })
  expect(argsFromFile('edit_document', '{"changes":[{"delete":"x"}]}')).toEqual({
    changes: [{ delete: 'x' }]
  })
  expect(() => argsFromFile('edit_document', 'not-json')).toThrow('JSON')
  expect(argsFromFile('vault_http_request', '{"url":"u"}')).toEqual({ url: 'u' })
  expect(argsFromFile('edit_spreadsheet', '[{"cell":"B2","value":99}]')).toEqual({
    changes: [{ cell: 'B2', value: 99 }]
  })
  expect(argsFromFile('edit_spreadsheet', '{"changes":[{"cell":"B2","value":99}],"save_as":"out.xlsx"}')).toEqual({
    // Where the file goes stands in the command, whose paths are checked.
    changes: [{ cell: 'B2', value: 99 }]
  })
  expect(() => argsFromFile('create_spreadsheet', 'a,b')).toThrow('JSON')
  expect(() => argsFromFile('edit_spreadsheet', 'a,b')).toThrow('JSON')
  expect(() => argsFromFile('approval_decide', 'x')).toThrow()
})

it('edits an existing Excel workbook through runEmployeeTool with undo audit', async () => {
  await writeFile(join(bench.home, 'rows.json'), '[{"name":"A","rows":[["Item","Amt"],["North",100],["Total","=SUM(B2:B2)"]]}]')
  expect(await run('create_spreadsheet', { path: 'sales.xlsx' }, 'rows.json')).toMatchObject({ isError: false })
  await writeFile(join(bench.home, 'edits.json'), '[{"append_rows":[["South",250]]}]')
  const edited = await run('edit_spreadsheet', { path: 'sales.xlsx' }, 'edits.json')
  expect(edited).toMatchObject({ isError: false, text: expect.stringContaining('350') })
  expect(bench.audits).toHaveLength(2)
})

it('edits an existing PowerPoint presentation through runEmployeeTool with undo audit', async () => {
  const deckSpec = {
    title: 'Deck',
    themeId: 'nebula-aura-light',
    design: { requireCitations: false },
    slides: [
      { id: 's1', layout: 'cover', title: 'Old Cover', citations: [] },
      { id: 's2', layout: 'summary', title: 'Old Summary', bullets: ['Item 1'], citations: [] }
    ]
  }
  await writeFile(join(bench.home, 'deck.json'), JSON.stringify(deckSpec))
  expect(
    await run('generate_presentation', { output_path: 'deck.pptx', run_visual_qa: false }, 'deck.json')
  ).toMatchObject({ isError: false })
  await writeFile(join(bench.home, 'pptx-edits.json'), '[{"slide":2,"set_title":"New Summary"}]')
  const edited = await run('edit_presentation', { path: 'deck.pptx' }, 'pptx-edits.json')
  expect(edited).toMatchObject({ isError: false, text: expect.stringContaining('New Summary') })
  expect(bench.audits).toHaveLength(2)
})
