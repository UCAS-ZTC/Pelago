// Unit tests for local file content reading & legacy/CJK text decoding (F-02).
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { afterEach, describe, expect, it } from 'vitest'
import { readLocalFileContent } from './filesystem-file-content-inspection'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pelago-f02-decode-'))
  tempDirs.push(dir)
  return dir
}

describe('readLocalFileContent legacy & CJK text decoding (F-02)', () => {
  it('decodes GBK/GB18030 Chinese CSV files cleanly without mojibake', async () => {
    const dir = await makeTempDir()
    const gbkCsv = '区域,销售额,毛利率\n华东区,1990000,21.0%\n华北区,1520000,19.5%\n'
    const filePath = join(dir, 'sales-gbk.csv')
    await writeFile(filePath, iconv.encode(gbkCsv, 'gbk'))

    const res = await readLocalFileContent(filePath)
    expect(res.isBinary).toBe(false)
    expect(res.content).toBe(gbkCsv)
    expect(res.content).not.toContain('\uFFFD')

    // Ultra-short GBK header where statistical detectors can lose confidence still decodes cleanly.
    const shortPath = join(dir, 'short-gbk.csv')
    await writeFile(shortPath, iconv.encode('华东区,销售额', 'gbk'))
    const shortRes = await readLocalFileContent(shortPath)
    expect(shortRes.isBinary).toBe(false)
    expect(shortRes.content).toBe('华东区,销售额')
  })

  it('decodes Big5, Shift_JIS, and UTF-16 LE/BE BOM text files while preserving UTF-8 fast path', async () => {
    const dir = await makeTempDir()

    const big5Text = '區域,銷售額\n台北,2850000\n高雄,1420000\n'
    const big5Path = join(dir, 'sales-big5.csv')
    await writeFile(big5Path, iconv.encode(big5Text, 'big5'))
    expect((await readLocalFileContent(big5Path)).content).toBe(big5Text)

    const sjisText = '日本語の地域データ,売上高\n東京エリア,3200000\n大阪エリア,2100000\n'
    const sjisPath = join(dir, 'sales-sjis.csv')
    await writeFile(sjisPath, iconv.encode(sjisText, 'shiftjis'))
    expect((await readLocalFileContent(sjisPath)).content).toBe(sjisText)

    const utf16Text = '区域,销售额\n华东区,500\n'
    const utf16LePath = join(dir, 'sales-utf16le.csv')
    await writeFile(
      utf16LePath,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(utf16Text, 'utf16le')])
    )
    const leRes = await readLocalFileContent(utf16LePath)
    expect(leRes.isBinary).toBe(false)
    expect(leRes.content).toBe(utf16Text)

    const utf16BePath = join(dir, 'sales-utf16be.csv')
    await writeFile(
      utf16BePath,
      Buffer.concat([Buffer.from([0xfe, 0xff]), iconv.encode(utf16Text, 'utf16be')])
    )
    const beRes = await readLocalFileContent(utf16BePath)
    expect(beRes.isBinary).toBe(false)
    expect(beRes.content).toBe(utf16Text)

    const utf8WithReplacement = 'UTF-8 中文 华东区 \uFFFD ok\n'
    const utf8Path = join(dir, 'valid-utf8.txt')
    await writeFile(utf8Path, utf8WithReplacement, 'utf8')
    const utf8Res = await readLocalFileContent(utf8Path)
    expect(utf8Res.isBinary).toBe(false)
    expect(utf8Res.content).toBe(utf8WithReplacement)
  })

  it('still rejects true NUL-containing binary files as binary', async () => {
    const dir = await makeTempDir()
    const binPath = join(dir, 'blob.dat')
    await writeFile(binPath, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02, 0x03]))
    const res = await readLocalFileContent(binPath)
    expect(res.isBinary).toBe(true)
    expect(res.content).toBe('')
  })
})
