// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store/index'
import * as runtimeRpc from '@/runtime/rpc/calls/runtime-rpc-call'
import * as restartStore from '../offers/native-chat-resume-on-restart-store'
import {
  collectCoveredRestartDirectSessionIds,
  dedupeUpdateRecoverySnapshot,
  PelagoUpdateRecoveryToastHost,
  readUpdateRecoverySnapshotWithRetry,
  UPDATE_RECOVERY_TOAST_ID
} from './PelagoUpdateRecoveryToastHost'
import type { UpdateRecoverySnapshotView } from './PelagoUpdateRecoveryToast'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

function makeSnapshot(overrides?: Partial<UpdateRecoverySnapshotView>): UpdateRecoverySnapshotView {
  return {
    schemaVersion: 1,
    interruptedByUpdate: true,
    interruptedAt: Date.now(),
    directSessions: [
      {
        sessionId: 'direct-1',
        turnId: 'turn-1',
        workspaceId: 'ws-1',
        title: 'Direct chat 1',
        promptPreview: 'Check build',
        botId: null,
        startedAt: Date.now() - 5000,
        interruptedAt: Date.now(),
        interruptedByUpdate: true
      }
    ],
    pipelineRuns: [
      {
        runId: 'run-1',
        pipelineId: 'pipe-1',
        pipelineName: 'Release SOP',
        worktreeId: 'ws-1',
        startedAt: Date.now() - 5000,
        interruptedAt: Date.now(),
        interruptedByUpdate: true
      }
    ],
    ...overrides
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('PelagoUpdateRecoveryToastHost runtime-ready retry & restart deduplication (W0-04)', () => {
  it('retries transient runtime-not-ready errors with bounded backoff and stops immediately on method_not_found', async () => {
    const snap = makeSnapshot()
    let attempts = 0
    const callRpc = vi.fn(async () => {
      attempts += 1
      if (attempts < 3) {
        throw new Error('Local runtime not ready yet')
      }
      return { snapshot: snap }
    })

    const promise = readUpdateRecoverySnapshotWithRetry({
      callRpc,
      retryDelaysMs: [50, 100, 200]
    })

    await vi.advanceTimersByTimeAsync(160)
    const result = await promise
    expect(callRpc).toHaveBeenCalledTimes(3)
    expect(result).toEqual({ available: true, snapshot: snap })

    const unsupportedRpc = vi.fn(async () => {
      throw new RuntimeRpcCallError(
        { id: 'rpc-1', ok: false, error: { code: 'method_not_found', message: 'Not supported' } },
        { kind: 'local' }
      )
    })
    const unsupportedResult = await readUpdateRecoverySnapshotWithRetry({
      callRpc: unsupportedRpc,
      retryDelaysMs: [50, 100]
    })
    expect(unsupportedRpc).toHaveBeenCalledTimes(1)
    expect(unsupportedResult).toEqual({ available: true, snapshot: null })
  })

  it('deduplicates Direct sessions already covered by NativeChatResumeToasts while retaining pipeline runs', () => {
    const covered = collectCoveredRestartDirectSessionIds(
      {
        candidates: [{ sessionId: 'direct-1' } as never],
        failed: [{ sessionId: 'direct-failed' } as never]
      },
      { entries: [{ candidate: { sessionId: 'direct-running' } as never }] }
    )
    expect(covered.has('direct-1')).toBe(true)
    expect(covered.has('direct-failed')).toBe(true)
    expect(covered.has('direct-running')).toBe(true)

    const mixed = makeSnapshot()
    const dedupedMixed = dedupeUpdateRecoverySnapshot(mixed, covered)
    expect(dedupedMixed).not.toBeNull()
    expect(dedupedMixed?.directSessions).toEqual([])
    expect(dedupedMixed?.pipelineRuns).toHaveLength(1)

    const directOnly = makeSnapshot({ pipelineRuns: [] })
    expect(dedupeUpdateRecoverySnapshot(directOnly, covered)).toBeNull()
  })

  it('retries after mount RPC failure, avoids duplicate Direct toasts, and dismisses when NativeChatResumeToasts covers all sessions', async () => {
    const toastCustomSpy = vi.spyOn(toast, 'custom').mockImplementation(() => UPDATE_RECOVERY_TOAST_ID)
    const toastDismissSpy = vi.spyOn(toast, 'dismiss').mockImplementation(() => UPDATE_RECOVERY_TOAST_ID)

    let coveredCandidates: { sessionId: string }[] = []
    vi.spyOn(restartStore, 'useLocalRestartOffersEnabled').mockReturnValue(true)
    vi.spyOn(restartStore, 'useNativeChatRestartOffer').mockImplementation(
      () => ({ candidates: coveredCandidates as never, failed: [], listedAt: 1 })
    )
    vi.spyOn(restartStore, 'useNativeChatRestartRun').mockReturnValue(null)

    const directOnlySnapshot = makeSnapshot({ pipelineRuns: [] })
    let rpcCalls = 0
    vi.spyOn(runtimeRpc, 'callRuntimeRpc').mockImplementation(async () => {
      rpcCalls += 1
      if (rpcCalls === 1) {
        throw new Error('Runtime starting')
      }
      return { snapshot: directOnlySnapshot } as never
    })

    useAppStore.setState({ workspaceSessionReady: false })
    act(() => root.render(<PelagoUpdateRecoveryToastHost />))

    // First attempt failed; advance past first retry delay (150ms) so second attempt succeeds.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(rpcCalls).toBe(2)
    expect(toastCustomSpy).toHaveBeenCalledTimes(1)

    // NativeChatResumeToasts now covers `direct-1` -> PelagoUpdateRecoveryToastHost dismisses its duplicate toast.
    coveredCandidates = [{ sessionId: 'direct-1' }]
    act(() => root.render(<PelagoUpdateRecoveryToastHost />))
    expect(toastDismissSpy).toHaveBeenCalledWith(UPDATE_RECOVERY_TOAST_ID)
  })
})
