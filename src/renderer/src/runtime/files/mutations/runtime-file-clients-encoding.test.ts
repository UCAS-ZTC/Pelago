import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpcMocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn(),
  callRuntimeFileMutation: vi.fn(),
  callRuntimeFileMutationWithCapabilities: vi.fn()
}))

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: rpcMocks.callRuntimeRpc
}))

vi.mock('./runtime-file-mutation-rpc', () => ({
  callRuntimeFileMutation: rpcMocks.callRuntimeFileMutation,
  callRuntimeFileMutationWithCapabilities: rpcMocks.callRuntimeFileMutationWithCapabilities,
  isRuntimeConnectionChangedError: () => false
}))

import { readRuntimeFileContent } from '../reads/runtime-file-read-client'
import { clearObservedRemoteHostEncodingSupportForTesting } from '../reads/runtime-remote-file-content'
import {
  RemoteHostEncodingUpgradeRequiredError,
  writeRuntimeFile
} from './runtime-file-mutation-client'
import { FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY } from '../../../../../shared/file-write/file-write-disk-precondition'

describe('Remote file clients lossless encoding & legacy orcad guard (R2-17)', () => {
  const remoteContext = {
    target: { kind: 'environment' as const, environmentId: 'env-wsl' },
    worktreeId: 'wt-1',
    worktreePath: '/home/dev/repo',
    expectedExecutionHostId: 'local' as const
  }

  beforeEach(() => {
    vi.clearAllMocks()
    clearObservedRemoteHostEncodingSupportForTesting()
  })

  it('threads encoding through remote files.read and returns detected encoding metadata', async () => {
    rpcMocks.callRuntimeRpc.mockResolvedValueOnce({
      worktree: 'wt-1',
      relativePath: 'notes.txt',
      content: '中文GBK内容',
      truncated: false,
      byteLength: 14,
      encoding: 'gbk',
      hasBom: false
    })

    const res = await readRuntimeFileContent({
      target: remoteContext.target,
      filePath: '/home/dev/repo/notes.txt',
      relativePath: 'notes.txt',
      worktreeId: 'wt-1',
      encoding: 'gbk'
    })

    expect(rpcMocks.callRuntimeRpc).toHaveBeenCalledWith(
      remoteContext.target,
      'files.read',
      expect.objectContaining({
        relativePath: 'notes.txt',
        encoding: 'gbk'
      }),
      expect.anything()
    )
    expect(res).toEqual({
      content: '中文GBK内容',
      isBinary: false,
      encoding: 'gbk'
    })
  })

  it('threads encoding into files.writeIfUnchanged when remote host supports encoding', async () => {
    // First read observes modern host encoding support.
    rpcMocks.callRuntimeRpc.mockResolvedValueOnce({
      worktree: 'wt-1',
      relativePath: 'notes.txt',
      content: '中文GBK内容',
      truncated: false,
      byteLength: 14,
      encoding: 'gbk',
      hasBom: false
    })
    await readRuntimeFileContent({
      target: remoteContext.target,
      filePath: '/home/dev/repo/notes.txt',
      relativePath: 'notes.txt',
      worktreeId: 'wt-1'
    })

    let plannedCall: { method?: string; params?: unknown } | null = null
    rpcMocks.callRuntimeFileMutationWithCapabilities.mockImplementationOnce(
      async (_target, _method, plan) => {
        plannedCall = await plan([FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY])
        return { ok: true }
      }
    )

    const result = await writeRuntimeFile(
      remoteContext,
      '/home/dev/repo/notes.txt',
      '已更新中文GBK内容',
      undefined,
      { expectedSignature: 'sig-1', requireLosslessUtf8: true },
      undefined,
      'gbk'
    )

    expect(result).toEqual({ ok: true })
    expect(plannedCall).toEqual({
      method: 'files.writeIfUnchanged',
      params: expect.objectContaining({
        relativePath: 'notes.txt',
        content: '已更新中文GBK内容',
        encoding: 'gbk',
        diskPrecondition: { expectedSignature: 'sig-1', requireLosslessUtf8: true }
      })
    })
  })

  it('refuses safely with pelago.ide.encoding.remoteHostUpgradeRequired on legacy orcad lacking encoding support', async () => {
    // Legacy orcad returns files.read payload without `encoding` field.
    rpcMocks.callRuntimeRpc.mockResolvedValueOnce({
      worktree: 'wt-1',
      relativePath: 'legacy.txt',
      content: 'legacy text',
      truncated: false,
      byteLength: 11
    })

    await expect(
      writeRuntimeFile(
        remoteContext,
        '/home/dev/repo/legacy.txt',
        '更新中文',
        undefined,
        undefined,
        undefined,
        'gbk'
      )
    ).rejects.toBeInstanceOf(RemoteHostEncodingUpgradeRequiredError)

    // Never silently overwrites as UTF-8 on legacy host!
    expect(rpcMocks.callRuntimeFileMutation).not.toHaveBeenCalled()
    expect(rpcMocks.callRuntimeFileMutationWithCapabilities).not.toHaveBeenCalled()
  })

  it('still allows UTF-8 writes on legacy orcad without upgrade error', async () => {
    rpcMocks.callRuntimeFileMutation.mockResolvedValueOnce({ ok: true })
    const result = await writeRuntimeFile(
      remoteContext,
      '/home/dev/repo/plain.txt',
      'hello utf8',
      undefined,
      undefined,
      undefined,
      'utf-8'
    )
    expect(result).toEqual({ ok: true })
    expect(rpcMocks.callRuntimeFileMutation).toHaveBeenCalledTimes(1)
  })
})
