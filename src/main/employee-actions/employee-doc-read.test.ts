// Parity, CLI, permission, look-around, and error tests for `pelago bot doc read` (`read_file`).
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_HANDLERS } from '../../cli/bots/pelago-employee-tools'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { lookAroundToolDecision } from '../bots/bot-look-around-policy'
import { pdfText } from '../google/google-pdf-text'
import { PELAGO_CLI_COMMAND_TIERS } from '../pelago-direct/pelago-cli-command-tiers'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { isOwnCliRead } from '../pelago-direct/pelago-direct-own-cli-read'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { assertLookAroundMayCall } from '../runtime/rpc/look-around-rpc-guard'
import {
  resetWordPageCounterForTests,
  setWordPageCounterForTests
} from '../pelago-office-files/pelago-docx-word-pages'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

vi.mock('../google/google-pdf-text-client', () => ({
  pdfTextViaWorker: (data: Uint8Array, opts?: Parameters<typeof pdfText>[1]) => pdfText(data, opts)
}))

let bench: EngineBench
let currentActsForOwner = true
let currentReadOnlyMode: 'look-around' | null = null

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: (
    _runtime: unknown,
    sessionId: string,
    options?: { allowLookAround?: boolean }
  ) => {
    if (sessionId === 'chat-1') {
      return { bot: bench.bot, isIsolatedStep: false }
    }
    if (sessionId === 'look-1' && options?.allowLookAround) {
      return { bot: bench.bot, isIsolatedStep: false }
    }
    return null
  },
  employeeToolContext: async (
    _deps: unknown,
    _employee: unknown,
    input: { actsForOwner?: boolean; readOnlyMode?: 'look-around' | null }
  ) => ({
    ...bench.context(),
    actsForOwner: input.actsForOwner ?? currentActsForOwner,
    readOnlyMode: input.readOnlyMode ?? currentReadOnlyMode,
    ...(input.actsForOwner === false
      ? { readonlyAllowedDirs: [], subordinateHomes: [], writableAllowedDirs: [] }
      : {})
  })
}))

/** Minimal spec-valid multi-page PDF 1.4 binary for testing read_file page slicing and outline mode. */
function buildMinimalPdf(pages: readonly string[]): Buffer {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  const pageObjIds: number[] = []
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  for (const text of pages) {
    const ops = `BT /F1 12 Tf 72 720 Td (${esc(text)}) Tj ET`
    const contentId = objects.length + 1
    objects.push(`<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`)
    const pageId = objects.length + 1
    pageObjIds.push(pageId)
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`
    )
  }
  objects[1] = `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>`
  const parts: string[] = ['%PDF-1.4\n']
  const offsets: number[] = [0]
  let cursor = Buffer.byteLength(parts[0]!, 'latin1')
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(cursor)
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
    parts.push(entry)
    cursor += Buffer.byteLength(entry, 'latin1')
  }
  const xref = cursor
  parts.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`)
  for (let i = 1; i < offsets.length; i += 1) {
    parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  }
  parts.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return Buffer.from(parts.join(''), 'latin1')
}

beforeEach(async () => {
  bench = await createEngineBench()
  currentActsForOwner = true
  currentReadOnlyMode = null
})

afterEach(() => {
  resetWordPageCounterForTests()
  return bench.dispose()
})

const runTool = (
  tool: Parameters<typeof runEmployeeTool>[1]['tool'],
  args: Record<string, unknown>,
  options: {
    sessionId?: string
    from?: string
    actsForOwner?: boolean
    readOnlyMode?: 'look-around' | null
  } = {}
) =>
  runEmployeeTool(
    {
      runtime: {},
      collab: {},
      folderOf: async () => bench.home,
      readSessionActsForOwner: () => options.actsForOwner ?? currentActsForOwner
    } as never,
    {
      bot: bench.bot,
      sessionId: options.sessionId ?? 'chat-1',
      permission: 'accept-edits',
      ...(options.actsForOwner !== undefined ? { actsForOwner: options.actsForOwner } : {}),
      ...(options.readOnlyMode !== undefined ? { readOnlyMode: options.readOnlyMode } : {}),
      tool,
      args,
      ...(options.from ? { from: options.from } : {}),
      signal: new AbortController().signal
    }
  )

const runDirectRead = async (args: Record<string, unknown>) => {
  const outcome = await dispatchDirectToolCall(
    { callId: 'direct-read', name: 'read_file', argsJson: JSON.stringify(args) },
    bench.context()
  )
  expect(outcome.kind).toBe('result')
  return outcome.kind === 'result' && outcome.part.kind === 'tool_result'
    ? { text: outcome.part.text, isError: outcome.part.isError }
    : null
}

describe('bot doc read / read_file parity across Office, PDF, and text files', () => {
  it('returns identical content to Pelago Direct read_file for DOCX, XLSX, PPTX, PDF, and plain text', async () => {
    await writeFile(join(bench.home, 'doc.md'), '# Quarterly Brief\n\nRevenue grew 22 percent.')
    await writeFile(
      join(bench.home, 'sheets.json'),
      JSON.stringify([
        { name: 'Summary', rows: [['Region', 'Revenue'], ['APAC', 420]] },
        { name: 'Detail', rows: [['SKU', 'Units'], ['Widget-X', 99]] }
      ])
    )
    await writeFile(
      join(bench.home, 'deck.json'),
      JSON.stringify({
        version: 1,
        revision: 1,
        title: 'Launch Deck',
        author: 'Pelago',
        themeId: 'nebula-aura-light',
        aspectRatio: '16:9',
        design: {
          density: 'balanced',
          minTitleFontPt: 22,
          minBodyFontPt: 14,
          minContrastRatio: 4.5,
          maxBulletsPerSlide: 6,
          maxWordsPerSlide: 150,
          requireCitations: false
        },
        slides: [
          {
            id: 'slide-1',
            layout: 'summary',
            title: 'Overview',
            bullets: ['Slide one bullet'],
            citations: []
          },
          {
            id: 'slide-2',
            layout: 'summary',
            title: 'Milestones',
            bullets: ['Slide two milestone'],
            citations: []
          }
        ]
      })
    )
    expect(await runTool('create_document', { path: 'brief.docx' }, { from: 'doc.md' })).toMatchObject({
      isError: false
    })
    expect(await runTool('create_spreadsheet', { path: 'metrics.xlsx' }, { from: 'sheets.json' })).toMatchObject({
      isError: false
    })
    expect(
      await runTool(
        'generate_presentation',
        { output_path: 'launch.pptx', strict_grounding: false, run_visual_qa: false },
        { from: 'deck.json' }
      )
    ).toMatchObject({
      isError: false
    })
    await writeFile(
      join(bench.home, 'report.pdf'),
      buildMinimalPdf(['Page one alpha summary 12345', 'Page two beta forecast 67890'])
    )
    await writeFile(join(bench.home, 'lines.txt'), 'L1\nL2\nL3\nL4\n')

    const cases: { args: Record<string, unknown>; expectedText: string }[] = [
      { args: { path: 'brief.docx' }, expectedText: 'Revenue grew 22 percent.' },
      { args: { path: 'metrics.xlsx', sheet_name: 'Detail' }, expectedText: 'Widget-X' },
      { args: { path: 'launch.pptx', start_page: 2, end_page: 2 }, expectedText: 'Slide two milestone' },
      { args: { path: 'report.pdf', start_page: 1, end_page: 1 }, expectedText: 'Page one alpha summary 12345' },
      { args: { path: 'report.pdf', start_page: 2, end_page: 2 }, expectedText: 'Page two beta forecast 67890' },
      { args: { path: 'report.pdf', outline_only: true }, expectedText: '2 total page(s)' },
      { args: { path: 'lines.txt', start_line: 2, end_line: 3 }, expectedText: 'L2' }
    ]

    for (const entry of cases) {
      const viaEmployeeTool = await runTool('read_file', entry.args)
      const viaDirect = await runDirectRead(entry.args)
      expect(viaEmployeeTool, JSON.stringify(entry.args)).toEqual(viaDirect)
      expect(viaEmployeeTool.isError, JSON.stringify(entry.args)).toBe(false)
      expect(viaEmployeeTool.text, JSON.stringify(entry.args)).toContain(entry.expectedText)
    }
    expect(bench.sheets).toEqual([])
  })

  it('returns clear errors on missing, corrupt PDF, and binary files (never empty text)', async () => {
    await writeFile(join(bench.home, 'corrupt.pdf'), Buffer.from('not a real pdf at all'))
    await writeFile(join(bench.home, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))

    for (const path of ['does-not-exist.pdf', 'corrupt.pdf', 'image.png']) {
      const viaEmployeeTool = await runTool('read_file', { path })
      const viaDirect = await runDirectRead({ path })
      expect(viaEmployeeTool, path).toEqual(viaDirect)
      expect(viaEmployeeTool.isError, path).toBe(true)
      expect(viaEmployeeTool.text.trim().length, path).toBeGreaterThan(10)
    }
  })

  it('returns picture dimensions/orientation and viewer guidance on bot doc read without image data in text or --json output', async () => {
    const png = new PNG({ width: 120, height: 80 })
    const pngBytes = PNG.sync.write(png)
    // Minimal EXIF orientation=6 (stored on its side) JPEG: raw 4032 x 3024 -> upright 3024 x 4032.
    const exifTiff = Buffer.alloc(26)
    exifTiff[0] = 0x49
    exifTiff[1] = 0x49
    exifTiff.writeUInt16LE(0x002a, 2)
    exifTiff.writeUInt32LE(8, 4)
    exifTiff.writeUInt16LE(1, 8)
    exifTiff.writeUInt16LE(0x0112, 10)
    exifTiff.writeUInt16LE(3, 12)
    exifTiff.writeUInt32LE(1, 14)
    exifTiff.writeUInt16LE(6, 18)
    const exifHeader = Buffer.from('Exif\0\0', 'ascii')
    const app1 = Buffer.alloc(4 + exifHeader.byteLength + exifTiff.byteLength)
    app1[0] = 0xff
    app1[1] = 0xe1
    app1.writeUInt16BE(2 + exifHeader.byteLength + exifTiff.byteLength, 2)
    exifHeader.copy(app1, 4)
    exifTiff.copy(app1, 4 + exifHeader.byteLength)
    const sof0 = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x0b, 0xd0, 0x0f, 0xc0, 0x01, 0x01, 0x11, 0x00])
    const rotatedJpg = Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof0, Buffer.from([0xff, 0xd9])])

    await writeFile(join(bench.home, 'badge.png'), pngBytes)
    await writeFile(join(bench.home, 'store.jpg'), rotatedJpg)

    const viaCliTool = await runTool('read_file', { path: 'store.jpg' })
    const directOutcome = await dispatchDirectToolCall(
      { callId: 'direct-pic', name: 'read_file', argsJson: JSON.stringify({ path: 'store.jpg' }) },
      { ...bench.context(), supportsVision: true }
    )
    expect(directOutcome.kind).toBe('result')
    const directText =
      directOutcome.kind === 'result' && directOutcome.part.kind === 'tool_result'
        ? directOutcome.part.text
        : ''
    expect(viaCliTool.isError).toBe(false)
    expect(viaCliTool.text.split('\n')[0]).toBe(directText)
    expect(viaCliTool.text).toContain('Picture store.jpg: JPG, 3024 x 4032 pixels as you see it (stored on its side),')
    expect(viaCliTool.text).toContain('open it with your own image viewer tool')
    expect(Object.keys(viaCliTool).toSorted()).toEqual(['isError', 'text'])

    // Verify CLI handler output in both plain and --json modes never embeds raw/base64 image payloads.
    const handler = PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc read']!
    for (const jsonMode of [false, true]) {
      const printed: string[] = []
      const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
        printed.push(args.map(String).join(' '))
      })
      try {
        await handler(
          {
            client: {
              call: async (_method: string, params: { args: Record<string, unknown> }) => ({
                ok: true,
                result: await runTool('read_file', params.args)
              })
            },
            cwd: bench.home,
            positionals: [],
            flags: new Map<string, string | boolean>([['file', 'badge.png']]),
            json: jsonMode
          } as never
        )
      } finally {
        logSpy.mockRestore()
      }
      const output = printed.join('\n')
      expect(output).toContain('Picture badge.png: PNG, 120 x 80 pixels,')
      expect(output).toContain('open it with your own image viewer tool')
      expect(output).not.toContain(pngBytes.toString('base64'))
      if (jsonMode) {
        const parsed = JSON.parse(output) as { ok: boolean; result: Record<string, unknown> }
        expect(parsed.ok).toBe(true)
        expect(Object.keys(parsed.result).toSorted()).toEqual(['isError', 'text'])
      }
    }

    // Look-around mode can inspect picture metadata too.
    const lookPic = await runTool('read_file', { path: 'badge.png' }, {
      sessionId: 'look-1',
      readOnlyMode: 'look-around'
    })
    expect(lookPic.isError).toBe(false)
    expect(lookPic.text).toContain('Picture badge.png: PNG, 120 x 80 pixels,')
  })
})

describe('bot doc read CLI wiring, permissions, external turns, and look-around', () => {
  it('maps hyphenated CLI flags to bots.employeeTool.run with tool read_file', async () => {
    const calls: { method: string; params: Record<string, unknown> }[] = []
    const handler = PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc read']!
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    try {
      await handler(
        {
          client: {
            call: async (method: string, params: Record<string, unknown>) => {
              calls.push({ method, params })
              return { result: { text: 'ok', isError: false } }
            }
          },
          cwd: bench.home,
          positionals: [],
          flags: new Map<string, string | boolean>([
            ['file', 'report.pdf'],
            ['start-page', '2'],
            ['end-page', '4'],
            ['sheet-name', 'Summary'],
            ['start-line', '10'],
            ['end-line', '20'],
            ['outline-only', true],
            ['exact-pages', true]
          ]),
          json: false
        } as never
      )
    } finally {
      writeSpy.mockRestore()
    }
    expect(calls).toEqual([
      {
        method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        params: expect.objectContaining({
          tool: 'read_file',
          args: {
            path: resolve(bench.home, 'report.pdf'),
            start_page: 2,
            end_page: 4,
            sheet_name: 'Summary',
            start_line: 10,
            end_line: 20,
            outline_only: true,
            exact_pages: true
          }
        })
      }
    ])
    await expect(
      handler({
        client: { call: vi.fn() },
        cwd: bench.home,
        positionals: [],
        flags: new Map(),
        json: false
      } as never)
    ).rejects.toThrow('Required: --file')
  })

  it('allows reading home, shared, and project folders; asks on .env; denies outside, symlink, and external turns', async () => {
    const sharedDir = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
    await mkdir(sharedDir, { recursive: true })
    await writeFile(join(sharedDir, 'shared.txt'), 'shared delivery content')
    await writeFile(join(bench.project, 'spec.txt'), 'project spec content')
    await symlink(join(bench.root, 'outside.txt'), join(bench.home, 'escape.txt'))
    bench.setWritableAllowedDirs([sharedDir])

    expect(await runTool('read_file', { path: join(sharedDir, 'shared.txt') })).toMatchObject({
      isError: false,
      text: expect.stringContaining('shared delivery content')
    })
    expect(await runTool('read_file', { path: join(bench.project, 'spec.txt') })).toMatchObject({
      isError: false,
      text: expect.stringContaining('project spec content')
    })
    expect(bench.sheets).toEqual([])

    // Reading .env asks the owner even in autonomous mode (never dead-ends on missing prompt registry).
    bench.setPolicy('autonomous')
    bench.setApprove(false)
    const deniedSecret = await runTool('read_file', { path: '.env' })
    expect(deniedSecret.isError).toBe(true)
    expect(bench.sheets).toHaveLength(1)

    bench.setApprove(true)
    const approvedSecret = await runTool('read_file', { path: '.env' })
    expect(approvedSecret).toMatchObject({ isError: false, text: expect.stringContaining('text of .env') })
    expect(bench.sheets).toHaveLength(2)

    // Non-forbidden outside path asks once instead of refusing outright; rejecting blocks it, approving reads it.
    bench.setApprove(false)
    expect((await runTool('read_file', { path: join(bench.root, 'outside.txt') })).isError).toBe(true)
    expect(bench.sheets).toHaveLength(3)
    bench.setApprove(true)
    expect(await runTool('read_file', { path: join(bench.root, 'outside.txt') })).toMatchObject({
      isError: false,
      text: expect.stringContaining('elsewhere')
    })
    expect(bench.sheets).toHaveLength(4)
    // Symlink escape is still refused directly without popping a sheet.
    expect((await runTool('read_file', { path: 'escape.txt' })).isError).toBe(true)
    expect(bench.sheets).toHaveLength(4)

    // External turn (`actsForOwner: false`): matches Pelago Direct's strict denial.
    bench.setPolicy('balanced')
    expect((await runTool('read_file', { path: 'notes.md' }, { actsForOwner: false })).isError).toBe(true)
    expect((await runTool('read_file', { path: '.env' }, { actsForOwner: false })).isError).toBe(true)
  })

  it('allows bot doc read in look-around mode while blocking .env and tidy-up', async () => {
    expect(PELAGO_CLI_COMMAND_TIERS['bot doc read']).toBe('view')
    expect(isEmployeeToolCommand('pelago bot doc read --file report.pdf --start-page 1')).toBe(true)
    expect(lookAroundToolDecision('Bash', { command: 'pelago bot doc read --file report.pdf' }).decision).toBe(
      'allow'
    )
    expect(
      isOwnCliRead('pelago bot doc read --file notes.md', {
        launchDirectory: bench.home,
        actsForOwner: true,
        readOnlyMode: null
      })
    ).toBe(true)
    expect(
      isOwnCliRead('pelago bot doc read --file .env', {
        launchDirectory: bench.home,
        actsForOwner: true,
        readOnlyMode: null
      })
    ).toBe(false)

    const lookRuntime = {
      lookAround: {
        botOfLook: (id: string) => (id === 'look-1' ? 'bot-1' : null),
        botOfTidyUp: (id: string) => (id === 'tidy-1' ? 'bot-1' : null)
      }
    } as never
    expect(() =>
      assertLookAroundMayCall(
        lookRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { callerSessionId: 'look-1', tool: 'read_file' }
      )
    ).not.toThrow()
    expect(() =>
      assertLookAroundMayCall(
        lookRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { callerSessionId: 'look-1', tool: 'create_document' }
      )
    ).toThrow()
    expect(() =>
      assertLookAroundMayCall(
        lookRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { callerSessionId: 'tidy-1', tool: 'read_file' }
      )
    ).toThrow()

    const readHome = await runTool('read_file', { path: 'notes.md' }, {
      sessionId: 'look-1',
      readOnlyMode: 'look-around'
    })
    expect(readHome).toMatchObject({ isError: false, text: expect.stringContaining('text of notes.md') })
    const readSecret = await runTool('read_file', { path: '.env' }, {
      sessionId: 'look-1',
      readOnlyMode: 'look-around'
    })
    expect(readSecret.isError).toBe(true)
    expect(bench.sheets).toEqual([])
  })

  it('never asks for approval on exact_pages across all 3 engines and 3 policies, blocks Word in look-around, and shows CLI hint on borderline create_document', async () => {
    const nearOneMd = Array.from(
      { length: 28 },
      (_, i) => `第${i + 1}条：请核对本周各门店排班记录、原料库存台账与冷链温度巡检结果并签字确认。`
    ).join('\n\n')
    await writeFile(join(bench.home, 'border.md'), nearOneMd)
    const created = await runTool('create_document', { path: 'border.docx' }, { from: 'border.md' })
    expect(created.isError).toBe(false)
    expect(created.text).toContain('pelago bot doc read --file border.docx --exact-pages for the real number')

    const countSpy = vi.fn(async () => ({
      status: 'counted' as const,
      pages: 1,
      lastPageFillPct: 93,
      cached: false
    }))
    setWordPageCounterForTests({ count: countSpy, clearCache: () => {} })

    const cliCmd = 'pelago bot doc read --file border.docx --exact-pages'
    expect(isEmployeeToolCommand(cliCmd)).toBe(true)
    expect(lookAroundToolDecision('Bash', { command: cliCmd }).decision).toBe('allow')

    for (const permissionMode of ['ask', 'accept-edits', 'full-access'] as const) {
      expect(
        classifyDirectToolPolicy('read_file', { path: 'border.docx', exact_pages: true }, {
          permissionMode,
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          launchDirectory: bench.home,
          isBotSession: true,
          actsForOwner: true
        }).decision,
        `policy ${permissionMode}`
      ).toBe('allow')
      expect(
        classifyDirectToolPolicy('run_shell', { command: cliCmd }, {
          permissionMode,
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          launchDirectory: bench.home,
          isBotSession: true,
          actsForOwner: true
        }).decision,
        `cli ${permissionMode}`
      ).toBe('allow')
    }

    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      bench.setPolicy(policy)
      expect(await bench.askDirect('read_file', { path: 'border.docx', exact_pages: true }), `direct ${policy}`).toBe(
        'runs'
      )
      expect(
        await bench.askAcp({
          kind: 'execute',
          title: cliCmd,
          rawInput: { CommandLine: cliCmd, WaitMsBeforeAsync: 10_000 }
        }),
        `agy ${policy}`
      ).toBe('runs')
      expect(
        await bench.askCodex(
          { type: 'commandExecution', status: 'inProgress' },
          {
            method: 'item/commandExecution/requestApproval',
            params: { command: `/bin/bash -lc '${cliCmd}'`, cwd: bench.home }
          }
        ),
        `codex ${policy}`
      ).toBe('runs')
    }

    const ownerRead = await runTool('read_file', { path: 'border.docx', exact_pages: true })
    expect(ownerRead.isError).toBe(false)
    expect(ownerRead.text).toContain('Pages: 1 (counted by Word on this computer), ~93% of page used')
    expect(countSpy).toHaveBeenCalledTimes(1)

    const lookRead = await runTool(
      'read_file',
      { path: 'border.docx', exact_pages: true },
      { sessionId: 'look-1', readOnlyMode: 'look-around' }
    )
    expect(lookRead.isError).toBe(false)
    expect(lookRead.text).toContain('estimated from')
    expect(lookRead.text).toContain('disabled in look-around mode')
    expect(countSpy).toHaveBeenCalledTimes(1)
    expect(bench.sheets).toEqual([])
  })
})
