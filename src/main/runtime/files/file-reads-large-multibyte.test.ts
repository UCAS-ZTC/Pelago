// Regression tests for D030 and D031:
// - D030: >512 KiB UTF-16LE / UTF-16BE BOM files decode cleanly without hitting binary_file or
//   splitting a UTF-16 code unit / surrogate pair at the read-limit boundary.
// - D031: >512 KiB Chinese UTF-8 files stay UTF-8 (never misdetected as GB18030 mojibake) and
//   truncation never splits a multibyte UTF-8 sequence or emits trailing U+FFFD.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MOBILE_FILE_READ_MAX_BYTES } from './file-preview-budget'
import { RuntimeFileReads } from './file-reads'
import { truncateMobileFilePreview } from '../terminal/artifacts/artifact-integrity'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-d030-d031-'))
  tempDirs.push(dir)
  return dir
}

function makeFileReads(worktreePath: string) {
  return new RuntimeFileReads({
    requireStore: () =>
      ({
        getSettings: () => ({}),
        getRepos: () => [{ id: 'repo-1', path: worktreePath }],
        getFolderWorkspaces: () => [{ id: 'fw-1', folderPath: worktreePath }]
      }) as never,
    resolveRuntimeFileTarget: async () =>
      ({
        worktree: { id: 'folder:fw-1', path: worktreePath, executionHostId: 'local' },
        executionHostId: 'local',
        route: { kind: 'local' }
      }) as never
  })
}

function hasUnpairedSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return true
      }
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('large UTF-16 BOM and Chinese UTF-8 file reads never corrupt boundary characters (D030/D031)', () => {
  it('decodes >512 KiB UTF-16LE and UTF-16BE BOM files cleanly without binary_file or split surrogates (D030)', async () => {
    const dir = makeTempDir()
    const reader = makeFileReads(dir)

    // Build UTF-16LE BOM file exceeding 512 KiB with surrogate pairs right across the 512 KiB boundary.
    const textLe = `A${'🚀'.repeat(140_000)}`
    const bufLe = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(textLe, 'utf16le')])
    expect(bufLe.byteLength).toBeGreaterThan(MOBILE_FILE_READ_MAX_BYTES)
    writeFileSync(join(dir, 'large-utf16le.txt'), bufLe)

    const resLe = await reader.readMobileFile('folder:fw-1', 'large-utf16le.txt')
    expect(resLe.encoding).toBe('utf-16le')
    expect(resLe.hasBom).toBe(true)
    expect(resLe.truncated).toBe(true)
    expect(resLe.content.startsWith('A🚀')).toBe(true)
    expect(resLe.content.includes('\uFFFD')).toBe(false)
    expect(hasUnpairedSurrogate(resLe.content)).toBe(false)

    // Build UTF-16BE BOM file exceeding 512 KiB.
    const bodyLe = Buffer.from('中'.repeat(280_000), 'utf16le')
    bodyLe.swap16()
    const bufBe = Buffer.concat([Buffer.from([0xfe, 0xff]), bodyLe])
    expect(bufBe.byteLength).toBeGreaterThan(MOBILE_FILE_READ_MAX_BYTES)
    writeFileSync(join(dir, 'large-utf16be.txt'), bufBe)

    const resBe = await reader.readMobileFile('folder:fw-1', 'large-utf16be.txt')
    expect(resBe.encoding).toBe('utf-16be')
    expect(resBe.hasBom).toBe(true)
    expect(resBe.truncated).toBe(true)
    expect(resBe.content.startsWith('中中中')).toBe(true)
    expect(resBe.content.includes('\uFFFD')).toBe(false)
  })

  it('decodes >512 KiB Chinese UTF-8 files as utf-8 without mojibake or trailing U+FFFD (D031)', async () => {
    const dir = makeTempDir()
    const reader = makeFileReads(dir)

    // Case 1: 524289 bytes read -> ends mid-3-byte Chinese char (524289 = 1 + 174762*3 + 2).
    const zhOffset = `a${'中'.repeat(200_000)}`
    writeFileSync(join(dir, 'large-zh-offset.txt'), zhOffset, 'utf8')
    const resOffset = await reader.readMobileFile('folder:fw-1', 'large-zh-offset.txt')
    expect(resOffset.encoding).toBe('utf-8')
    expect(resOffset.truncated).toBe(true)
    expect(resOffset.content.includes('\uFFFD')).toBe(false)
    expect(resOffset.content.startsWith('a中中中')).toBe(true)
    expect(resOffset.content.endsWith('中')).toBe(true)

    // Case 2: Pure Chinese text -> 524288 % 3 === 2 -> truncateMobileFilePreview must not cut mid-char!
    const zhPure = '中'.repeat(200_000)
    writeFileSync(join(dir, 'large-zh-pure.txt'), zhPure, 'utf8')
    const resPure = await reader.readMobileFile('folder:fw-1', 'large-zh-pure.txt')
    expect(resPure.encoding).toBe('utf-8')
    expect(resPure.truncated).toBe(true)
    expect(resPure.content.includes('\uFFFD')).toBe(false)
    expect(resPure.content.endsWith('中')).toBe(true)

    // Direct check on truncateMobileFilePreview itself.
    const directTrunc = truncateMobileFilePreview(zhPure)
    expect(directTrunc.truncated).toBe(true)
    expect(directTrunc.content.includes('\uFFFD')).toBe(false)
    expect(Buffer.byteLength(directTrunc.content, 'utf8')).toBeLessThanOrEqual(
      MOBILE_FILE_READ_MAX_BYTES
    )
    expect(directTrunc.content.endsWith('中')).toBe(true)
  })
})
