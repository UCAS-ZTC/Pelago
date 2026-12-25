import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { afterEach, describe, expect, it } from 'vitest'
import { writeLocalTextFileWithDiskPrecondition } from './local-disk-write-precondition'
import { decodeLocalTextBufferWithMeta } from './local-text-buffer-decoding'
import { encodeLocalTextBuffer, UnrepresentableEncodingError } from './local-text-buffer-encoding'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('local text buffer encoding/decoding lossless round-trip (R1-33)', () => {
  it('detects UTF-8, UTF-8 BOM, UTF-16LE, UTF-16BE, and GB18030 accurately', async () => {
    const utf8 = await decodeLocalTextBufferWithMeta(Buffer.from('Hello 世界', 'utf8'))
    expect(utf8).toEqual({ content: 'Hello 世界', encoding: 'utf-8' })

    const utf8Bom = await decodeLocalTextBufferWithMeta(
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('BOM 文本', 'utf8')])
    )
    expect(utf8Bom).toEqual({ content: 'BOM 文本', encoding: 'utf-8-bom' })

    const utf16leBuf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('宽字符', 'utf16le')])
    const utf16le = await decodeLocalTextBufferWithMeta(utf16leBuf)
    expect(utf16le).toEqual({ content: '宽字符', encoding: 'utf-16le' })

    const utf16beBuf = Buffer.concat([
      Buffer.from([0xfe, 0xff]),
      iconv.encode('大端文本', 'utf16-be')
    ])
    const utf16be = await decodeLocalTextBufferWithMeta(utf16beBuf)
    expect(utf16be).toEqual({ content: '大端文本', encoding: 'utf-16be' })

    const gbkBuf = iconv.encode('财务报表,金额\r\n一月,1000\r\n', 'gb18030')
    const gbk = await decodeLocalTextBufferWithMeta(gbkBuf)
    expect(gbk.encoding).toBe('gb18030')
    expect(gbk.content).toBe('财务报表,金额\r\n一月,1000\r\n')
  })

  it('preserves GB18030 and UTF-16LE bytes identically on edit & write without converting to UTF-8', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-enc-'))
    tempDirs.push(dir)

    const gbkPath = join(dir, 'legacy.csv')
    const initialGbk = iconv.encode('名称,数值\n测试,1\n', 'gb18030')
    writeFileSync(gbkPath, initialGbk)

    const updatedText = '名称,数值\n测试,2\n'
    const res = await writeLocalTextFileWithDiskPrecondition(gbkPath, updatedText, undefined, 'gb18030')
    expect(res.ok).toBe(true)
    const writtenBytes = readFileSync(gbkPath)
    expect(writtenBytes.equals(iconv.encode(updatedText, 'gb18030'))).toBe(true)
    expect(await decodeLocalTextBufferWithMeta(writtenBytes)).toEqual({
      content: updatedText,
      encoding: 'gb18030'
    })

    const utf16Path = join(dir, 'wide.txt')
    const res16 = await writeLocalTextFileWithDiskPrecondition(utf16Path, '你好 UTF16', undefined, 'utf-16le')
    expect(res16.ok).toBe(true)
    const bytes16 = readFileSync(utf16Path)
    expect(bytes16[0]).toBe(0xff)
    expect(bytes16[1]).toBe(0xfe)
    expect(await decodeLocalTextBufferWithMeta(bytes16)).toEqual({
      content: '你好 UTF16',
      encoding: 'utf-16le'
    })
  })

  it('throws UnrepresentableEncodingError instead of silently writing "?" when encoding emoji into GBK', async () => {
    await expect(encodeLocalTextBuffer('状态正常 🚀', 'gbk')).rejects.toBeInstanceOf(
      UnrepresentableEncodingError
    )
    const dir = mkdtempSync(join(tmpdir(), 'pelago-enc-err-'))
    tempDirs.push(dir)
    const target = join(dir, 'gbk.txt')
    const original = iconv.encode('原始内容', 'gbk')
    writeFileSync(target, original)

    await expect(
      writeLocalTextFileWithDiskPrecondition(target, '新增 🚀 表情', undefined, 'gbk')
    ).rejects.toBeInstanceOf(UnrepresentableEncodingError)
    // Original file on disk must remain untouched!
    expect(readFileSync(target).equals(original)).toBe(true)
  })
})
