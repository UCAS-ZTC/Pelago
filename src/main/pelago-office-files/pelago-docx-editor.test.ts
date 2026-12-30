// End-to-end tests for edit_document, bot doc edit CLI, read-side picture summary, security & atomicity.
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync, deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_HANDLERS } from '../../cli/bots/pelago-employee-tools'
import { formatHelp } from '../../cli/discovery/help'
import { COMMAND_SPECS } from '../../cli/specs'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { createCompactToolController } from '../pelago-direct/pelago-direct-compact-tools'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { toolsForDirectMode } from '../pelago-direct/pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { healDirectToolCall } from '../pelago-direct/pelago-direct-tool-schema-repair'
import { extractDocxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../runtime/construction/runtime-desktop-surface'
import { readOfficeParts } from './office-test-package'
import { buildDocxFromMarkdown } from './pelago-docx-writer'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-docx-edit-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  setRuntimeDesktopSurface(null)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.byteLength, 0)
    const tag = Buffer.from(type, 'ascii')
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])) >>> 0, 0)
    return Buffer.concat([len, tag, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const scanW = Math.min(width, 4)
  const scanH = Math.min(height, 4)
  const raw = Buffer.alloc(scanH * (1 + scanW * 3))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function makeJpegWithExif(width: number, height: number, orientation = 1): Buffer {
  const soi = Buffer.from([0xff, 0xd8])
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x01, 0x00, 0x60, 0x00, 0x60, 0x00, 0x00
  ])
  const app1Parts: Buffer[] = []
  if (orientation !== 1) {
    const tiff = Buffer.alloc(26)
    tiff.write('II', 0, 'ascii')
    tiff.writeUInt16LE(42, 2)
    tiff.writeUInt32LE(8, 4)
    tiff.writeUInt16LE(1, 8)
    tiff.writeUInt16LE(0x0112, 10)
    tiff.writeUInt16LE(3, 12)
    tiff.writeUInt32LE(1, 14)
    tiff.writeUInt16LE(orientation, 18)
    const exifPayload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff])
    const app1Hdr = Buffer.alloc(4)
    app1Hdr[0] = 0xff
    app1Hdr[1] = 0xe1
    app1Hdr.writeUInt16BE(exifPayload.byteLength + 2, 2)
    app1Parts.push(app1Hdr, exifPayload)
  }
  const sof0 = Buffer.alloc(13)
  sof0[0] = 0xff
  sof0[1] = 0xc0
  sof0.writeUInt16BE(11, 2)
  sof0[4] = 8
  sof0.writeUInt16BE(height, 5)
  sof0.writeUInt16BE(width, 7)
  sof0[9] = 1
  sof0[10] = 1
  sof0[11] = 0x11
  sof0[12] = 0
  return Buffer.concat([soi, app0, ...app1Parts, sof0, Buffer.from([0xff, 0xd9])])
}

function makeRawZip(entries: Record<string, string | Buffer>, encrypted = false): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  const flag = encrypted ? 0x01 : 0x00
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const comp = deflateRawSync(rawBuf)
    const sum = crc32(rawBuf) >>> 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(flag, 6)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(sum, 14)
    lh.writeUInt32LE(comp.byteLength, 18)
    lh.writeUInt32LE(rawBuf.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    locals.push(lh, nameBuf, comp)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(flag, 8)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(sum, 16)
    cd.writeUInt32LE(comp.byteLength, 20)
    cd.writeUInt32LE(rawBuf.byteLength, 24)
    cd.writeUInt16LE(nameBuf.byteLength, 28)
    cd.writeUInt32LE(offset, 42)
    centrals.push(cd, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + comp.byteLength
  }
  const cdBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cdBuf, eocd])
}

describe('edit_document on Pelago-generated .docx files', () => {
  it('shows picture number, size and alt text in read_file, then resizes to 7cm keeping 1 page', async () => {
    const dir = makeDir()
    writeFileSync(join(dir, 'store.png'), makePng(600, 400))
    const ctx = { launchDirectory: dir, sessionId: 'edit-boss-1', actsForOwner: true }

    const created = await executeDirectSandboxedTool(
      'create_document',
      {
        path: 'partner-brief.docx',
        markdown: [
          '---',
          'header: 合伙人月度小结',
          'page_numbers: true',
          '---',
          '# 合伙人月度小结',
          '',
          '本月营收 128 万，环比增长 14%。',
          '',
          '![门头照片](store.png){width=4cm}',
          '',
          '下月计划拓展两家合作门店。'
        ].join('\n')
      },
      ctx
    )
    expect(created.isError).toBe(false)

    // Read side shows picture #1, current size, filename, and alt text right after layout line.
    const readBefore = await execDirectReadFile({ path: 'partner-brief.docx' }, ctx)
    expect(readBefore.isError).toBe(false)
    const lines = readBefore.text.split('\n')
    expect(lines[0]).toContain('[Document Map · DOCX] partner-brief.docx')
    expect(lines[1]).toMatch(/^Pictures: #1 4 x 2\.7 cm "store\.png" \(alt: 门头照片\)/)

    // Resize picture #1 to 7cm wide (proportional 3:2 -> 4.7cm tall) and tighten spacing to stay 1 page.
    const origBytes = readFileSync(join(dir, 'partner-brief.docx'))
    const origZip = openOoxmlZipArchive(origBytes)
    const origPng = Buffer.from(origZip.readEntryBytes('word/media/image1.png')!)
    const origHeader = Buffer.from(origZip.readEntryBytes('word/header1.xml')!)

    const edited = await executeDirectSandboxedTool(
      'edit_document',
      {
        path: 'partner-brief.docx',
        changes: [
          { picture: '门头照片', width: '7cm' },
          { replace: '128 万', with: '**135 万**' },
          { layout: { margins: 2, line_spacing: 1.2 } }
        ]
      },
      ctx
    )
    expect(edited.isError).toBe(false)
    expect(edited.text).toContain('Resized picture #1')
    expect(edited.text).toContain('7 x 4.7 cm')
    expect(edited.text).toContain('~1 page')
    expect(edited.text).toContain('Pictures: #1 7 x 4.7 cm')

    const nextBytes = readFileSync(join(dir, 'partner-brief.docx'))
    const part = readOfficeParts(nextBytes)
    const docXml = part('word/document.xml')
    // Both wp:extent and a:ext updated proportionally to 7cm = 2,520,000 EMU x 1,680,000 EMU.
    expect(docXml).toContain('<wp:extent cx="2520000" cy="1680000"/>')
    expect(docXml).toContain('<a:ext cx="2520000" cy="1680000"/>')
    // Replacement bolded "135 万".
    expect(docXml).toContain('<w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">135 万</w:t>')
    // Untouched media and header parts remain byte-for-byte identical.
    const nextZip = openOoxmlZipArchive(nextBytes)
    expect(Buffer.compare(origPng, Buffer.from(nextZip.readEntryBytes('word/media/image1.png')!))).toBe(0)
    expect(Buffer.compare(origHeader, Buffer.from(nextZip.readEntryBytes('word/header1.xml')!))).toBe(0)
  })

  it('supports replace (all, headers/footers, XML escaping), delete (paragraph & table row), insert_after, and picture replace/delete', async () => {
    const dir = makeDir()
    writeFileSync(join(dir, 'old.png'), makePng(400, 200))
    writeFileSync(join(dir, 'new-photo.jpg'), makeJpegWithExif(3200, 2400, 6))
    writeFileSync(join(dir, 'extra.png'), makePng(300, 300))

    // Inject desktop image shrinker to verify picture replace_with reuses shrink + EXIF pipeline.
    let shrinkCalls = 0
    setRuntimeDesktopSurface({
      ...getRuntimeDesktopSurface(),
      prepareDocxImage: ({ exifOrientation }) => {
        shrinkCalls += 1
        expect(exifOrientation).toBe(6)
        return { bytes: makeJpegWithExif(800, 1600, 1), mime: 'image/jpeg' }
      }
    })

    const ctx = { launchDirectory: dir, sessionId: 'edit-ops-2', actsForOwner: true }
    await executeDirectSandboxedTool(
      'create_document',
      {
        path: 'report.docx',
        markdown: [
          '---',
          'header: Alpha 公司内部',
          'footer: Alpha 版权所有',
          '---',
          '# Alpha 季度汇报',
          '',
          'Alpha 团队完成全部目标。',
          '',
          '待删草稿段落。',
          '',
          '| 门店 | 业绩 |',
          '| --- | ---: |',
          '| 东区 | 500 |',
          '| 废止门店 | 0 |',
          '',
          '![旧图](old.png){width=6cm}'
        ].join('\n')
      },
      ctx
    )

    const out = await executeDirectSandboxedTool(
      'edit_document',
      {
        path: 'report.docx',
        save_as: 'report-v2.docx',
        changes: [
          { replace: 'Alpha', with: 'Beta & Co <CN>', all: true },
          { delete: '待删草稿段落' },
          { delete: '废止门店' },
          {
            insert_after: 'start',
            markdown: '机密编号：2026-01'
          },
          {
            insert_after: 'Beta & Co <CN> 团队完成',
            markdown: '## 新增亮点\n\n- 门店翻台率提升\n- 客户复购增长\n\n1. 第一步\n2. 第二步\n\n| 项 | 值 |\n| --- | --- |\n| 达标 | 98% |\n\n![附加图](extra.png){width=5cm}'
          },
          {
            insert_after: 'end',
            markdown: '落款：运营部'
          },
          { picture: '旧图', replace_with: 'new-photo.jpg', width: '6cm' },
          { picture: '附加图', delete: true }
        ]
      },
      ctx
    )
    expect(out.isError).toBe(false)
    expect(shrinkCalls).toBe(1)
    expect(out.text).toContain('Saved edited Word document report-v2.docx')
    expect(out.text).toContain('Shrunk 1 large image')

    // Original report.docx untouched because save_as was used.
    expect(extractDocxGroundingSource(readFileSync(join(dir, 'report.docx'))).text).toContain('Alpha')

    const v2Bytes = readFileSync(join(dir, 'report-v2.docx'))
    const part = readOfficeParts(v2Bytes)
    expect(part('word/header1.xml')).toContain('Beta &amp; Co &lt;CN&gt;')
    expect(part('word/footer1.xml')).toContain('Beta &amp; Co &lt;CN&gt;')
    const extracted = extractDocxGroundingSource(v2Bytes, 'report-v2.docx')
    expect(extracted.text).toContain('机密编号：2026-01')
    expect(extracted.text).toContain('Beta & Co <CN> 季度汇报')
    expect(extracted.text).toContain('新增亮点')
    expect(extracted.text).toContain('门店翻台率提升')
    expect(extracted.text).toContain('落款：运营部')
    expect(extracted.text).not.toContain('待删草稿段落')
    expect(extracted.text).not.toContain('废止门店')
    // Deleted picture ("附加图") removed cleanly; replaced picture ("旧图") has upright 1:2 portrait ratio -> 6 x 12 cm.
    expect(extracted.docxMetrics?.pictures).toHaveLength(1)
    expect(extracted.docxMetrics?.pictures?.[0]).toMatchObject({ widthCm: 6, heightCm: 12 })
    // Orphaned old.png and extra.png cleaned from package media.
    const media = openOoxmlZipArchive(v2Bytes).listEntries().filter((e) => e.startsWith('word/media/'))
    expect(media).toHaveLength(1)
    expect(media[0]).toMatch(/\.jpeg$/)
  })

  it('validates all changes atomically before writing, reports closest text and ambiguity locations', async () => {
    const dir = makeDir()
    const ctx = { launchDirectory: dir, sessionId: 'edit-atomic', actsForOwner: true }
    await executeDirectSandboxedTool(
      'create_document',
      { path: 'doc.docx', markdown: '# 标题\n\n第一段包含目标词。\n\n第二段包含目标词。' },
      ctx
    )
    const beforeBytes = readFileSync(join(dir, 'doc.docx'))

    // Ambiguous replace without all:true refuses without writing even after a prior valid change.
    const ambig = await executeDirectSandboxedTool(
      'edit_document',
      {
        path: 'doc.docx',
        changes: [
          { replace: '标题', with: '新标题' },
          { replace: '目标词', with: '替换词' }
        ]
      },
      ctx
    )
    expect(ambig.isError).toBe(true)
    expect(ambig.text).toContain('Change #2 (replace)')
    expect(ambig.text).toContain('found 2 matches')
    expect(ambig.text).toContain('paragraph #2')
    expect(ambig.text).toContain('paragraph #3')
    expect(Buffer.compare(beforeBytes, readFileSync(join(dir, 'doc.docx')))).toBe(0)

    // Missing text reports closest match in file and writes nothing.
    const missing = await executeDirectSandboxedTool(
      'edit_document',
      {
        path: 'doc.docx',
        changes: [{ delete: '第一段包含目标字' }]
      },
      ctx
    )
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('Change #1 (delete)')
    expect(missing.text).toContain('Closest text in file')
    expect(missing.text).toContain('第一段包含目标词')
    expect(Buffer.compare(beforeBytes, readFileSync(join(dir, 'doc.docx')))).toBe(0)
  })

  it('rejects macro-enabled, encrypted, corrupt, outside, and symlinked files cleanly', async () => {
    const dir = makeDir()
    const outside = makeDir()
    const validBytes = buildDocxFromMarkdown('# Hello\n\nWorld').bytes
    writeFileSync(join(outside, 'ext.docx'), validBytes)
    symlinkSync(join(outside, 'ext.docx'), join(dir, 'link.docx'))
    writeFileSync(join(dir, 'macro.docm'), validBytes)
    // Renamed .docx containing vbaProject.bin
    const withVba = makeRawZip({
      '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>hi</w:t></w:r></w:p></w:body></w:document>',
      'word/vbaProject.bin': Buffer.from('vba')
    })
    writeFileSync(join(dir, 'sneaky-macro.docx'), withVba)
    writeFileSync(join(dir, 'zip-enc.docx'), makeRawZip({ 'word/document.xml': '<w:document/>' }, true))
    writeFileSync(
      join(dir, 'ole-enc.docx'),
      Buffer.concat([
        Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
        Buffer.alloc(32),
        Buffer.from('EncryptedPackage', 'utf16le')
      ])
    )
    writeFileSync(join(dir, 'corrupt.docx'), 'not a zip file')

    const ctx = { launchDirectory: dir, sessionId: 'edit-sec', actsForOwner: true }
    const cases: [string, RegExp][] = [
      ['macro.docm', /Macro-enabled/i],
      ['sneaky-macro.docx', /macros \(VBA\)/i],
      ['zip-enc.docx', /encrypted\/password-protected/i],
      ['ole-enc.docx', /encrypted\/password-protected/i],
      ['corrupt.docx', /not a valid/i],
      ['link.docx', /symbolic link|escapes/i],
      [join(outside, 'ext.docx'), /escapes|allowed folders/i]
    ]
    for (const [path, pattern] of cases) {
      const res = await executeDirectSandboxedTool(
        'edit_document',
        { path, changes: [{ replace: 'hi', with: 'bye' }] },
        ctx
      )
      expect(res.isError, path).toBe(true)
      expect(res.text, path).toMatch(pattern)
    }

    // Can read from readonlyAllowedDirs when save_as writes into own home.
    const readonlyCtx = {
      launchDirectory: dir,
      sessionId: 'edit-ro',
      readonlyAllowedDirs: [outside],
      actsForOwner: true
    }
    const savedCopy = await executeDirectSandboxedTool(
      'edit_document',
      {
        path: join(outside, 'ext.docx'),
        save_as: 'my-copy.docx',
        changes: [{ replace: 'World', with: 'Pelago' }]
      },
      readonlyCtx
    )
    expect(savedCopy.isError).toBe(false)
    expect(existsSync(join(dir, 'my-copy.docx'))).toBe(true)
    expect(extractDocxGroundingSource(readFileSync(join(dir, 'my-copy.docx'))).text).toContain('Pelago')
  })

  it('snapshots before overwrite for undo, works via CLI bot doc edit extension dispatch, and is discoverable in compact mode', async () => {
    const dir = makeDir()
    writeFileSync(join(dir, 'memo.docx'), buildDocxFromMarkdown('# Memo\n\nOld text').bytes)
    const before = { existed: true }
    const governance = {
      isBotActive: () => true,
      capturePreFileSnapshot: vi.fn(async () => before),
      recordFileAudit: vi.fn(async () => undefined)
    }
    const notifyWorkspaceFileChanged = vi.fn()
    const dispatched = await dispatchDirectToolCall(
      {
        callId: 'ed-1',
        name: 'edit_document',
        argsJson: JSON.stringify({ path: 'memo.docx', changes: [{ replace: 'Old text', with: 'New text' }] })
      },
      {
        sessionId: 'edit-audit-1',
        agent: 'pelago-direct',
        botId: 'secretary',
        launchDirectory: dir,
        turnScope: { kind: 'turn', turnItemId: 't-1' },
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        secrets: [],
        prompts: new PelagoDirectPromptRegistry(),
        sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
        signal: new AbortController().signal,
        isBotHomeSession: true,
        actsForOwner: true,
        pelagoDirectCollab: {
          readGovernancePolicy: async () => 'balanced',
          executionGovernance: governance,
          notifyWorkspaceFileChanged
        } as never
      }
    )
    expect(dispatched).toMatchObject({ kind: 'result', part: { isError: false } })
    expect(governance.capturePreFileSnapshot).toHaveBeenCalledTimes(1)
    expect(governance.recordFileAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'exec.file_write', op: 'overwrite', displayPath: 'memo.docx', before })
    )
    expect(notifyWorkspaceFileChanged).toHaveBeenCalledWith(expect.objectContaining({ path: 'memo.docx' }))

    // CLI `bot doc edit` dispatches .docx -> edit_document, rejects .docm and unknown extensions cleanly.
    const handler = PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc edit']!
    const callSpy = vi.fn(async () => ({ result: { text: 'Edited memo.docx', isError: false } }))
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await handler({
        client: { call: callSpy } as never,
        cwd: dir,
        flags: new Map([
          ['file', 'memo.docx'],
          ['changes', 'edits.json'],
          ['save-as', 'memo-out.docx']
        ]),
        json: false,
        positionals: []
      } as never)
      expect(callSpy).toHaveBeenCalledWith(
        PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        expect.objectContaining({
          tool: 'edit_document',
          args: { path: join(dir, 'memo.docx'), save_as: join(dir, 'memo-out.docx') },
          from: join(dir, 'edits.json')
        }),
        expect.any(Object)
      )
      await expect(
        handler({
          client: { call: callSpy } as never,
          cwd: dir,
          flags: new Map([['file', 'bad.docm'], ['changes', 'edits.json']]),
          json: false,
          positionals: []
        } as never)
      ).rejects.toThrow(/Macro-enabled/i)
      const run = (file: string) =>
        handler({
          client: { call: callSpy } as never,
          cwd: dir,
          flags: new Map([['file', file], ['changes', 'edits.json']]),
          json: false,
          positionals: []
        } as never)
      await run('sheet.xlsx')
      expect(callSpy).toHaveBeenLastCalledWith(
        PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        expect.objectContaining({ tool: 'edit_spreadsheet', args: { path: join(dir, 'sheet.xlsx') } }),
        expect.any(Object)
      )
      await run('deck.pptx')
      expect(callSpy).toHaveBeenLastCalledWith(
        PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        expect.objectContaining({ tool: 'edit_presentation', args: { path: join(dir, 'deck.pptx') } }),
        expect.any(Object)
      )
      await expect(run('notes.txt')).rejects.toThrow(/\.docx, \.xlsx or \.pptx/i)
    } finally {
      logSpy.mockRestore()
    }

    // Compact catalog, search keywords, alias healing, and CLI --help.
    const full = toolsForDirectMode(null, 'default')
    // There from the start: who does not see it takes the file apart with a script.
    const shown = createCompactToolController(full).getActiveTools().map(({ name }) => name)
    expect(shown).toEqual(expect.arrayContaining(['edit_document', 'edit_spreadsheet']))
    expect(healDirectToolCall({ name: 'edit_word', argsJson: '{"path":"a.docx","changes":[]}' }, full).name).toBe(
      'edit_document'
    )
    const cliHelp = formatHelp(COMMAND_SPECS, ['bot', 'doc', 'edit'])
    expect(cliHelp).toContain('--file')
    expect(cliHelp).toContain('--changes')
    expect(cliHelp).toContain('--save-as')
  })
})
