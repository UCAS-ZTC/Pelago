// Regression test for v0.1.19 Office preview access control: local desktop owner vs confined agent/remote callers.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD } from '../../runtime/rpc/methods/pelago-artifacts-office-preview'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeMinimalDocx(text: string): Buffer {
  const entries: Record<string, string> = {
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
  }
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.from(content, 'utf8')
    const dataBuf = deflateRawSync(rawBuf)
    const checksum = crc32(rawBuf) >>> 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(checksum, 14)
    lh.writeUInt32LE(dataBuf.byteLength, 18)
    lh.writeUInt32LE(rawBuf.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    localParts.push(lh, nameBuf, dataBuf)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(checksum, 16)
    cd.writeUInt32LE(dataBuf.byteLength, 20)
    cd.writeUInt32LE(rawBuf.byteLength, 24)
    cd.writeUInt16LE(nameBuf.byteLength, 28)
    cd.writeUInt32LE(offset, 42)
    centralParts.push(cd, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + dataBuf.byteLength
  }
  const cdBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, cdBuf, eocd])
}

describe('pelago.artifacts.previewOffice owner vs confined access', () => {
  it('allows local Desktop owner with worktreeId to preview external verified Office files while confining paired remote callers', async () => {
    const externalDir = mkdtempSync(join(tmpdir(), 'pelago-ext-office-'))
    const worktreeDir = mkdtempSync(join(tmpdir(), 'pelago-wt-office-'))
    tempDirs.push(externalDir, worktreeDir)
    const externalDocx = join(externalDir, 'board-pack.docx')
    writeFileSync(externalDocx, makeMinimalDocx('Revenue reached $2.4M in Q4'))

    const fakeRuntime = {
      listManagedWorktrees: async () => ({
        worktrees: [{ id: 'wt-active', path: worktreeDir }]
      }),
      bots: { list: () => [] }
    }

    // 1. Local Desktop owner with an active worktreeId CAN preview an external verified Office file.
    const ownerRes = await PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
      { filePath: externalDocx, worktreeId: 'wt-active' },
      {
        caller: { kind: 'renderer', id: 'desktop-owner' },
        runtime: fakeRuntime
      } as never
    )
    expect(ownerRes.text).toContain('Revenue reached $2.4M in Q4')

    // 2. Paired remote caller MUST stay confined to worktreeId and be denied external paths.
    await expect(
      PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD.handler(
        { filePath: externalDocx, worktreeId: 'wt-active' },
        {
          caller: { kind: 'remote', id: 'mobile-1' },
          pairedDeviceId: 'dev_mobile_1',
          runtime: fakeRuntime
        } as never
      )
    ).rejects.toThrow(/confined|access denied|outside|not allowed/i)
  })
})
