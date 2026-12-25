// Adversarial security tests for R1-02: folderSnapshot.* RPC owner gates (8 callers x 2 host modes) & relativePaths forwarding.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { folderSnapshotService } from '../../../../filesystem/folder-snapshot/folder-snapshot-service'
import { setRuntimeDesktopSurface } from '../../../construction/runtime-desktop-surface'
import type { RpcContext } from '../../core'
import { attachBotCliAuthToContext } from '../../server/bot-cli-auth-tokens'
import { FOLDER_SNAPSHOT_METHODS } from './folder-snapshot-methods'

function setDesktopHost(enabled: boolean): void {
  setRuntimeDesktopSurface(
    enabled
      ? {
          showNotification: () => true,
          sendToRenderers: () => {},
          hasWindow: () => true,
          hasLiveRenderer: () => true,
          sendToWindow: () => true,
          requestRenderer: () => Promise.reject(new Error('not used'))
        }
      : null
  )
}

function makeCtx(
  caller: RpcContext['caller'],
  opts?: { pairedDeviceId?: string; callerScope?: RpcContext['callerScope']; botCli?: boolean; plugin?: boolean }
): RpcContext {
  const ctx = {
    caller,
    ...(opts?.pairedDeviceId ? { pairedDeviceId: opts.pairedDeviceId } : {}),
    ...(opts?.callerScope ? { callerScope: opts.callerScope } : {}),
    ...(opts?.plugin ? { plugin: { id: 'p-1', name: 'p-1' } } : {}),
    runtime: {
      resolveManagedFolderWorkspace: () => ({
        workspace: { id: 'demo', folderPath: '/tmp/demo' },
        hostId: 'local'
      })
    }
  } as unknown as RpcContext
  if (opts?.botCli) {
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-bot-1' })
  }
  return ctx
}

afterEach(() => {
  vi.restoreAllMocks()
  setRuntimeDesktopSurface(null)
})

describe('R1-02 folderSnapshot.* RPC authorization gates & selective rollback forwarding', () => {
  const ensureMethod = FOLDER_SNAPSHOT_METHODS.find((m) => m.name === 'folderSnapshot.ensureBaseline')!
  const diffMethod = FOLDER_SNAPSHOT_METHODS.find((m) => m.name === 'folderSnapshot.statusDiff')!
  const checkpointMethod = FOLDER_SNAPSHOT_METHODS.find((m) => m.name === 'folderSnapshot.createCheckpoint')!
  const rollbackMethod = FOLDER_SNAPSHOT_METHODS.find((m) => m.name === 'folderSnapshot.rollback')!
  const discardMethod = FOLDER_SNAPSHOT_METHODS.find((m) => m.name === 'folderSnapshot.discard')!

  it('blocks all 6 unauthorized callers (and paired desktop on desktop host) with 0 service calls across all 5 RPC methods', async () => {
    setDesktopHost(true)
    const ensureSpy = vi.spyOn(folderSnapshotService, 'ensureBaseline').mockResolvedValue({ available: true } as never)
    const diffSpy = vi.spyOn(folderSnapshotService, 'statusDiff').mockResolvedValue({ changes: [] } as never)
    const cpSpy = vi.spyOn(folderSnapshotService, 'createCheckpoint').mockResolvedValue({ available: true } as never)
    const rbSpy = vi.spyOn(folderSnapshotService, 'rollback').mockResolvedValue({
      summary: { available: true },
      restoredCount: 1,
      removedCount: 0
    } as never)
    const discardSpy = vi.spyOn(folderSnapshotService, 'discard').mockResolvedValue({ discarded: true } as never)

    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'd1' },
      { pairedDeviceId: 'd1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    for (const [m, p] of [
      [ensureMethod, { workspaceId: 'folder:demo' }],
      [diffMethod, { workspaceId: 'folder:demo' }],
      [checkpointMethod, { workspaceId: 'folder:demo' }],
      [rollbackMethod, { workspaceId: 'folder:demo' }],
      [discardMethod, { workspaceId: 'folder:demo' }]
    ] as const) {
      await expect(m.handler(p as never, pairedDesk)).rejects.toThrow(/\[local_desktop_only\]/)
    }

    const blockedCallers = [
      makeCtx({ kind: 'paired-device', deviceId: 'b1' }, { pairedDeviceId: 'b1', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }),
      makeCtx({ kind: 'paired-device', deviceId: 'm1' }, { pairedDeviceId: 'm1', callerScope: { kind: 'mobile' } }),
      makeCtx({ kind: 'local-cli' }),
      makeCtx({ kind: 'paired-device', deviceId: 'ag-1', agent: true }),
      makeCtx({ kind: 'desktop' }, { botCli: true }),
      makeCtx({ kind: 'desktop' }, { plugin: true })
    ]
    for (const caller of blockedCallers) {
      await expect(ensureMethod.handler({ workspaceId: 'folder:demo' } as never, caller)).rejects.toThrow(/human owner/i)
      await expect(diffMethod.handler({ workspaceId: 'folder:demo' } as never, caller)).rejects.toThrow(/human owner/i)
      await expect(checkpointMethod.handler({ workspaceId: 'folder:demo' } as never, caller)).rejects.toThrow(/human owner/i)
      await expect(rollbackMethod.handler({ workspaceId: 'folder:demo' } as never, caller)).rejects.toThrow(/human owner/i)
      await expect(discardMethod.handler({ workspaceId: 'folder:demo' } as never, caller)).rejects.toThrow(/human owner/i)
    }

    expect(ensureSpy).not.toHaveBeenCalled()
    expect(diffSpy).not.toHaveBeenCalled()
    expect(cpSpy).not.toHaveBeenCalled()
    expect(rbSpy).not.toHaveBeenCalled()
    expect(discardSpy).not.toHaveBeenCalled()
  })

  it('allows desktop owner (and paired desktop on headless host) and forwards relativePaths to folderSnapshotService.rollback', async () => {
    setDesktopHost(true)
    const rbSpy = vi.spyOn(folderSnapshotService, 'rollback').mockResolvedValue({
      summary: { available: true },
      restoredCount: 1,
      removedCount: 0
    } as never)

    const localOwner = makeCtx({ kind: 'desktop' })
    await rollbackMethod.handler(
      { workspaceId: 'folder:demo', relativePaths: ['src/app.ts'] } as never,
      localOwner
    )
    expect(rbSpy).toHaveBeenCalledWith('folder:demo', '/tmp/demo', {
      executionHostId: 'local',
      relativePaths: ['src/app.ts']
    })

    // Headless orcad host allows authenticated paired desktop.
    setDesktopHost(false)
    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'd1' },
      { pairedDeviceId: 'd1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    await rollbackMethod.handler({ workspaceId: 'folder:demo', relativePaths: ['a.txt'] } as never, pairedDesk)
    expect(rbSpy).toHaveBeenCalledTimes(2)
  })
})
