import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RuntimeFileReads } from '../../../files/file-reads'
import { RuntimeFileMutations } from '../../../files/file-mutations'
import { UnrepresentableEncodingError } from '../../../../filesystem/local-file-io/local-text-buffer-encoding'
import {
  FileOpen,
  type PelagoTextEncodingId
} from '../../../../../shared/rpc-contract/filesystem/files-target-params'
import {
  FileWrite,
  FileWriteIfUnchanged
} from '../../../../../shared/rpc-contract/filesystem/files-mutation-params'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { FILE_METHODS } from './files'

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])
const UTF16LE_BOM = Buffer.from([0xff, 0xfe])

describe('Remote file RPC lossless encoding (R2-17)', () => {
  let rootDir: string
  let reads: RuntimeFileReads
  let mutations: RuntimeFileMutations

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'pelago-rpc-encoding-'))
    const worktree = {
      id: 'wt-1',
      repoId: 'repo-1',
      path: rootDir,
      displayName: 'demo',
      branch: 'main',
      head: 'abc1234',
      git: { branch: 'main', head: 'abc1234', isDetached: false }
    }
    const store = {
      getRepos: () => [{ id: 'repo-1', path: rootDir, displayName: 'demo' }],
      getWorktrees: () => [worktree],
      getFolderWorkspaces: () => [],
      getSettings: () => ({ followSymlinkedDirectories: false }),
      getAllWorktrees: () => [worktree]
    }
    const host = {
      requireStore: () => store as never,
      resolveRuntimeFileTarget: async () => ({
        worktree: worktree as never,
        executionHostId: 'local' as const
      })
    }
    reads = new RuntimeFileReads(host)
    mutations = new RuntimeFileMutations(host)
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it('validates optional encoding on FileOpen, FileWrite, and FileWriteIfUnchanged schemas', () => {
    expect(
      FileOpen.parse({ worktree: 'wt-1', relativePath: 'a.txt', encoding: 'gbk' })
    ).toMatchObject({ encoding: 'gbk' })
    expect(
      FileWrite.parse({
        worktree: 'wt-1',
        relativePath: 'a.txt',
        content: 'hello',
        encoding: 'shift_jis'
      })
    ).toMatchObject({ encoding: 'shift_jis' })
    expect(
      FileWriteIfUnchanged.parse({
        worktree: 'wt-1',
        relativePath: 'a.txt',
        content: 'hello',
        encoding: 'utf-16le',
        diskPrecondition: { expectedSignature: 'sig-1' }
      })
    ).toMatchObject({ encoding: 'utf-16le' })
    expect(() =>
      FileWrite.parse({
        worktree: 'wt-1',
        relativePath: 'a.txt',
        content: 'hello',
        encoding: 'not-a-real-encoding'
      })
    ).toThrow()
  })

  it('round-trips GBK, Shift_JIS, UTF-8 BOM, and UTF-16LE through files.read -> files.writeIfUnchanged losslessly', async () => {
    const readMethod = FILE_METHODS.find((m) => m.name === 'files.read')!
    const writeIfUnchangedMethod = FILE_METHODS.find((m) => m.name === 'files.writeIfUnchanged')!
    const runtime = {
      readMobileFile: reads.readMobileFile.bind(reads),
      writeFileExplorerFile: mutations.writeFileExplorerFile.bind(mutations)
    }

    const cases: {
      name: string
      initialText: string
      updatedText: string
      encoding: PelagoTextEncodingId
      expectedHasBom: boolean
      initialBytes: Buffer
      expectedUpdatedBytes: Buffer
    }[] = [
      {
        name: 'chinese-gbk.txt',
        initialText: '你好，远端编码测试！中文内容保持无损。',
        updatedText: '你好，远端编码测试！已保存修改。',
        encoding: 'gbk',
        expectedHasBom: false,
        initialBytes: iconv.encode('你好，远端编码测试！中文内容保持无损。', 'gbk'),
        expectedUpdatedBytes: iconv.encode('你好，远端编码测试！已保存修改。', 'gbk')
      },
      {
        name: 'japanese-sjis.txt',
        initialText: 'こんにちは世界、日本語テキストの保存テストです。',
        updatedText: 'こんにちは世界、更新後の日本語テキストです。',
        encoding: 'shift_jis',
        expectedHasBom: false,
        initialBytes: iconv.encode('こんにちは世界、日本語テキストの保存テストです。', 'shift_jis'),
        expectedUpdatedBytes: iconv.encode(
          'こんにちは世界、更新後の日本語テキストです。',
          'shift_jis'
        )
      },
      {
        name: 'bom-utf8.txt',
        initialText: 'UTF-8 BOM header line\n第二行',
        updatedText: 'UTF-8 BOM updated line\n第二行更新',
        encoding: 'utf-8-bom',
        expectedHasBom: true,
        initialBytes: Buffer.concat([UTF8_BOM, Buffer.from('UTF-8 BOM header line\n第二行', 'utf8')]),
        expectedUpdatedBytes: Buffer.concat([
          UTF8_BOM,
          Buffer.from('UTF-8 BOM updated line\n第二行更新', 'utf8')
        ])
      },
      {
        name: 'wide-utf16le.txt',
        initialText: 'UTF-16LE 内容测试',
        updatedText: 'UTF-16LE 更新内容测试',
        encoding: 'utf-16le',
        expectedHasBom: true,
        initialBytes: Buffer.concat([UTF16LE_BOM, Buffer.from('UTF-16LE 内容测试', 'utf16le')]),
        expectedUpdatedBytes: Buffer.concat([
          UTF16LE_BOM,
          Buffer.from('UTF-16LE 更新内容测试', 'utf16le')
        ])
      }
    ]

    for (const tc of cases) {
      const absPath = join(rootDir, tc.name)
      await writeFile(absPath, tc.initialBytes)

      const readRes = (await readMethod.handler(
        FileOpen.parse({
          worktree: 'wt-1',
          relativePath: tc.name,
          ...(tc.encoding === 'gbk' ? { encoding: 'gbk' } : {})
        }),
        { runtime } as never
      )) as { content: string; encoding: string; hasBom: boolean }

      expect(readRes.content).toBe(tc.initialText)
      expect(readRes.encoding).toBe(tc.encoding)
      expect(readRes.hasBom).toBe(tc.expectedHasBom)

      const writeRes = await writeIfUnchangedMethod.handler(
        FileWriteIfUnchanged.parse({
          worktree: 'wt-1',
          relativePath: tc.name,
          content: tc.updatedText,
          encoding: tc.encoding,
          expectedExecutionHostId: 'local',
          diskPrecondition: {
            expectedSignature: getDiskBaselineSignature(readRes.content),
            requireLosslessUtf8: true
          }
        }),
        { runtime } as never
      )
      expect(writeRes).toEqual({ ok: true })

      const onDisk = await readFile(absPath)
      expect(onDisk.equals(tc.expectedUpdatedBytes)).toBe(true)
    }
  })

  it('throws UnrepresentableEncodingError without corrupting disk bytes when writing emoji to remote GBK file', async () => {
    const writeMethod = FILE_METHODS.find((m) => m.name === 'files.write')!
    const runtime = {
      writeFileExplorerFile: mutations.writeFileExplorerFile.bind(mutations)
    }
    const absPath = join(rootDir, 'strict-gbk.txt')
    const originalBytes = iconv.encode('原始GBK文本', 'gbk')
    await writeFile(absPath, originalBytes)

    await expect(
      writeMethod.handler(
        FileWrite.parse({
          worktree: 'wt-1',
          relativePath: 'strict-gbk.txt',
          content: '包含不可映射表情 🚀',
          encoding: 'gbk',
          expectedExecutionHostId: 'local'
        }),
        { runtime } as never
      )
    ).rejects.toBeInstanceOf(UnrepresentableEncodingError)

    const afterDisk = await readFile(absPath)
    expect(afterDisk.equals(originalBytes)).toBe(true)
  })
})
