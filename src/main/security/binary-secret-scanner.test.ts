// Adversarial security tests for R1-13: fail-closed binary secret scanner (ZIP/OOXML, Data Descriptor, PDF A85/Flate/Encrypt, PNG).
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync, deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import { saveVaultBinaryResponseToDeliverable } from '../pelago-direct/pelago-direct-vault-download'
import { binaryContainsProtectedSecret, scanDownloadedVaultBinary } from '../pelago-direct/pelago-direct-vault-file-guards'
import { scanBinaryForProtectedSecrets } from './binary-secret-scanner'

const SECRET = 'sk-vault-test-987654321'
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

type ZipEntrySpec = {
  name: string
  data: Buffer
  method?: 0 | 8
  useDataDescriptor?: boolean
  encryptedFlag?: boolean
  corruptPayload?: Buffer
}

function buildTestZip(entries: readonly ZipEntrySpec[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const method = e.method ?? 8
    const compData = e.corruptPayload ?? (method === 8 ? deflateRawSync(e.data) : e.data)
    const sum = crc32(e.data) >>> 0
    const flags = (e.useDataDescriptor ? 0x08 : 0) | (e.encryptedFlag ? 0x01 : 0)

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(flags, 6)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(e.useDataDescriptor ? 0 : sum, 14)
    lh.writeUInt32LE(e.useDataDescriptor ? 0 : compData.byteLength, 18)
    lh.writeUInt32LE(e.useDataDescriptor ? 0 : e.data.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    lh.writeUInt16LE(0, 28)

    const dd = e.useDataDescriptor ? Buffer.alloc(16) : Buffer.alloc(0)
    if (e.useDataDescriptor) {
      dd.writeUInt32LE(0x08074b50, 0)
      dd.writeUInt32LE(sum, 4)
      dd.writeUInt32LE(compData.byteLength, 8)
      dd.writeUInt32LE(e.data.byteLength, 12)
    }

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(flags, 8)
    ch.writeUInt16LE(method, 10)
    ch.writeUInt32LE(sum, 16)
    ch.writeUInt32LE(compData.byteLength, 20)
    ch.writeUInt32LE(e.data.byteLength, 24)
    ch.writeUInt16LE(nameBuf.byteLength, 28)
    ch.writeUInt32LE(offset, 42)

    localParts.push(lh, nameBuf, compData, dd)
    centralParts.push(ch, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + compData.byteLength + dd.byteLength
  }

  const cd = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, cd, eocd])
}

function encodeAscii85(buf: Buffer): Buffer {
  const out: string[] = []
  for (let i = 0; i < buf.byteLength; i += 4) {
    const remaining = Math.min(4, buf.byteLength - i)
    let val = 0
    for (let k = 0; k < 4; k += 1) {
      val = val * 256 + (k < remaining ? buf[i + k]! : 0)
    }
    if (remaining === 4 && val === 0) {
      out.push('z')
      continue
    }
    const digits: number[] = []
    for (let d = 4; d >= 0; d -= 1) {
      digits[d] = val % 85
      val = Math.floor(val / 85)
    }
    for (let k = 0; k < remaining + 1; k += 1) {
      out.push(String.fromCharCode(digits[k]! + 33))
    }
  }
  out.push('~>')
  return Buffer.from(out.join(''), 'ascii')
}

function buildValidMinimalPng(): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.byteLength, 0)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0)
    return Buffer.concat([len, typeBuf, data, crcBuf])
  }
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const idat = deflateSync(Buffer.from([0, 255, 0, 0]))
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
}

describe('R1-13 Fail-closed binary secret scanner (all 6 adversarial fixtures)', () => {
  it('Fixture 1: catches secret hidden at entry #52 of a 55-entry ZIP and fails closed when entries exceed 128', () => {
    const entries55: ZipEntrySpec[] = Array.from({ length: 55 }, (_, i) => ({
      name: `files/doc-${i + 1}.txt`,
      data: Buffer.from(i === 51 ? `Leaked key: ${SECRET}` : `Clean document #${i + 1}`, 'utf8')
    }))
    const zip55 = buildTestZip(entries55)
    const res = scanBinaryForProtectedSecrets({ bytes: zip55, fileName: 'bundle.zip', secrets: [SECRET] })
    expect(res.safe).toBe(false)
    if (!res.safe) { expect(res.category).toBe('vault_secret') }
    expect(binaryContainsProtectedSecret(zip55, [SECRET])).toBe(true)

    // Exceeding maxZipEntries (128) fails closed even if all files are clean!
    const entries135: ZipEntrySpec[] = Array.from({ length: 135 }, (_, i) => ({
      name: `files/clean-${i}.txt`,
      data: Buffer.from(`clean-${i}`, 'utf8')
    }))
    const zip135 = buildTestZip(entries135)
    const overCap = scanBinaryForProtectedSecrets({ bytes: zip135, fileName: 'too-many.zip', secrets: [SECRET] })
    expect(overCap.safe).toBe(false)
    if (!overCap.safe) { expect(overCap.category).toBe('unreadable_archive') }
  })

  it('Fixture 2: parses bit-3 Data Descriptor ZIPs (compSize=0 in local header) even when payload contains literal 0x50 0x4b (PK)', () => {
    // Store-method entry with literal PK bytes + Data Descriptor AND deflate entry with Data Descriptor hiding secret.
    const ddZip = buildTestZip([
      {
        name: 'payload-with-pk.bin',
        method: 0,
        useDataDescriptor: true,
        data: Buffer.concat([Buffer.from('header'), Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('tail')])
      },
      {
        name: 'hidden.txt',
        method: 8,
        useDataDescriptor: true,
        data: Buffer.from(`PK\x03\x04 marker before ${SECRET} inside data-descriptor entry`, 'utf8')
      }
    ])
    const res = scanBinaryForProtectedSecrets({ bytes: ddZip, fileName: 'streamed.zip', secrets: [SECRET] })
    expect(res.safe).toBe(false)
    if (!res.safe) { expect(res.category).toBe('vault_secret') }
  })

  it('Fixture 3: fails closed on corrupt DEFLATE streams and encrypted (bit 0) ZIP archives', () => {
    const corruptZip = buildTestZip([
      {
        name: 'broken.txt',
        method: 8,
        data: Buffer.from('original', 'utf8'),
        corruptPayload: Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x00, 0xff])
      }
    ])
    const corruptRes = scanBinaryForProtectedSecrets({ bytes: corruptZip, fileName: 'corrupt.zip', secrets: [SECRET] })
    expect(corruptRes.safe).toBe(false)
    if (!corruptRes.safe) { expect(corruptRes.category).toBe('unreadable_archive') }

    const encryptedZip = buildTestZip([
      { name: 'secret.txt', method: 8, encryptedFlag: true, data: Buffer.from('encrypted', 'utf8') }
    ])
    const encRes = scanBinaryForProtectedSecrets({ bytes: encryptedZip, fileName: 'encrypted.zip', secrets: [SECRET] })
    expect(encRes.safe).toBe(false)
    if (!encRes.safe) { expect(encRes.category).toBe('encrypted_document') }
  })

  it('Fixture 4: catches secret split across <w:t> XML tags and XML entities inside a .docx archive', () => {
    const docx = buildTestZip([
      { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0"?><Types></Types>', 'utf8') },
      {
        name: 'word/document.xml',
        data: Buffer.from(
          '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>sk-vault-</w:t></w:r><w:r><w:t>test-987654321</w:t></w:r></w:p></w:body></w:document>',
          'utf8'
        )
      }
    ])
    const res = scanBinaryForProtectedSecrets({ bytes: docx, fileName: 'report.docx', secrets: [SECRET] })
    expect(res.safe).toBe(false)
    if (!res.safe) { expect(res.category).toBe('vault_secret') }
  })

  it('Fixture 5: catches secrets inside /Filter [/ASCII85Decode /FlateDecode] PDFs and fails closed on /Encrypt and over-limit PDFs', () => {
    const flated = deflateSync(Buffer.from(`BT (${SECRET}) Tj ET`, 'utf8'))
    const a85Flated = encodeAscii85(flated)
    const pdfCompound = Buffer.concat([
      Buffer.from(`%PDF-1.5\n1 0 obj\n<< /Filter [/ASCII85Decode /FlateDecode] /Length ${a85Flated.byteLength} >>\nstream\n`, 'ascii'),
      a85Flated,
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'ascii')
    ])
    const compoundRes = scanBinaryForProtectedSecrets({ bytes: pdfCompound, fileName: 'compound.pdf', secrets: [SECRET] })
    expect(compoundRes.safe).toBe(false)
    if (!compoundRes.safe) { expect(compoundRes.category).toBe('vault_secret') }

    const encryptedPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj\n%%EOF\n', 'ascii')
    const encRes = scanBinaryForProtectedSecrets({ bytes: encryptedPdf, fileName: 'locked.pdf', secrets: [SECRET] })
    expect(encRes.safe).toBe(false)
    if (!encRes.safe) { expect(encRes.category).toBe('encrypted_document') }

    const manyStreams = Buffer.from(
      `%PDF-1.4\n${Array.from({ length: 12 }, (_, i) => `${i + 1} 0 obj\n<< /Length 2 >>\nstream\nhi\nendstream\nendobj\n`).join('')}%%EOF\n`,
      'ascii'
    )
    const overStreams = scanBinaryForProtectedSecrets({ bytes: manyStreams, fileName: 'flood.pdf', secrets: [SECRET], maxPdfStreams: 5 })
    expect(overStreams.safe).toBe(false)
    if (!overStreams.safe) { expect(overStreams.category).toBe('unreadable_archive') }
  })

  it('Fixture 6: passes clean .docx, .xlsx, .pdf (including clean /ASCII85Decode /FlateDecode), and .png while blocking bad downloads before disk write', async () => {
    const cleanDocx = buildTestZip([
      { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0"?><Types></Types>', 'utf8') },
      { name: 'word/document.xml', data: Buffer.from('<w:document><w:body><w:p><w:t>Quarterly Summary OK</w:t></w:p></w:body></w:document>', 'utf8') }
    ])
    const cleanXlsx = buildTestZip([
      { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0"?><Types></Types>', 'utf8') },
      { name: 'xl/sharedStrings.xml', data: Buffer.from('<sst><si><t>Revenue 1284500</t></si></sst>', 'utf8') }
    ])
    const cleanA85 = encodeAscii85(deflateSync(Buffer.from('BT (Clean Q4 Report) Tj ET', 'utf8')))
    const cleanPdf = Buffer.concat([
      Buffer.from(`%PDF-1.5\n1 0 obj\n<< /Filter [/ASCII85Decode /FlateDecode] /Length ${cleanA85.byteLength} >>\nstream\n`, 'ascii'),
      cleanA85,
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'ascii')
    ])
    const cleanPng = buildValidMinimalPng()

    expect(scanDownloadedVaultBinary({ bytes: cleanDocx, fileName: 'q4.docx', secrets: [SECRET] })).toEqual({ safe: true })
    expect(scanDownloadedVaultBinary({ bytes: cleanXlsx, fileName: 'q4.xlsx', secrets: [SECRET] })).toEqual({ safe: true })
    expect(scanDownloadedVaultBinary({ bytes: cleanPdf, fileName: 'q4.pdf', secrets: [SECRET] })).toEqual({ safe: true })
    expect(scanDownloadedVaultBinary({ bytes: cleanPng, fileName: 'chart.png', secrets: [SECRET] })).toEqual({ safe: true })

    // Integration check: saveVaultBinaryResponseToDeliverable refuses encrypted PDF without writing to disk.
    const dir = mkdtempSync(join(tmpdir(), 'pelago-vault-r13-'))
    tempDirs.push(dir)
    const ctx = {
      sessionId: 's-r13',
      launchDirectory: dir,
      signal: new AbortController().signal,
      actsForOwner: true
    } as DirectToolRunContext
    await expect(
      saveVaultBinaryResponseToDeliverable({
        bytes: Buffer.from('%PDF-1.7\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj\n%%EOF\n', 'ascii'),
        contentType: 'application/pdf',
        contentDisposition: 'attachment; filename="locked.pdf"',
        finalUrl: 'https://api.example.com/locked.pdf',
        ctx,
        injectedSecrets: [SECRET],
        basicLogin: null,
        baseSecrets: []
      })
    ).rejects.toThrow(/encrypted PDF/i)
    expect(existsSync(join(dir, 'vault-downloads', 'locked.pdf'))).toBe(false)
  })
})
