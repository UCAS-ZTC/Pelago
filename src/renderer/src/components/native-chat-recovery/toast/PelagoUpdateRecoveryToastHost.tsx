// Startup host reading the update-quit recovery snapshot RPC with runtime-ready retry & restart-toast deduplication (W0-04).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store/index'
import {
  localNativeChatRestartStore,
  useLocalRestartOffersEnabled,
  useNativeChatRestartOffer,
  useNativeChatRestartRun
} from '../offers/native-chat-resume-on-restart-store'
import type { NativeChatRestartOffer } from '../offers/native-chat-restart-host-offer'
import type { ResumeRun } from '../runs/native-chat-resume-run'
import {
  PelagoUpdateRecoveryToast,
  type UpdateRecoverySnapshotView
} from './PelagoUpdateRecoveryToast'

export const UPDATE_RECOVERY_TOAST_ID = 'pelago:update-quit-recovery'
export const UPDATE_RECOVERY_RETRY_DELAYS_MS = [150, 400, 1000, 2000] as const
const LOCAL_TARGET = { kind: 'local' as const }

type UpdateRecoverySnapshotRpcResponse = { snapshot: UpdateRecoverySnapshotView | null }

type UpdateRecoveryResumeRpcResponse = {
  directResults: { sessionId: string; resumed: boolean; error?: string }[]
  pipelineResults: { runId: string; resumed: boolean; error?: string }[]
  snapshot: UpdateRecoverySnapshotView | null
}

/** Collects Direct session IDs already displayed or being resumed by `NativeChatResumeToasts`. */
export function collectCoveredRestartDirectSessionIds(
  offer: Pick<NativeChatRestartOffer, 'candidates' | 'failed'>,
  run: Pick<ResumeRun, 'entries'> | null
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const item of offer.candidates) {
    ids.add(item.sessionId)
  }
  for (const item of offer.failed) {
    ids.add(item.sessionId)
  }
  for (const entry of run?.entries ?? []) {
    ids.add(entry.candidate.sessionId)
  }
  return ids
}

/** Filters out Direct sessions already covered by `NativeChatResumeToasts`; returns null when nothing remains. */
export function dedupeUpdateRecoverySnapshot(
  snapshot: UpdateRecoverySnapshotView | null,
  coveredDirectSessionIds: ReadonlySet<string>
): UpdateRecoverySnapshotView | null {
  if (!snapshot) {
    return null
  }
  const directSessions =
    coveredDirectSessionIds.size === 0
      ? snapshot.directSessions
      : snapshot.directSessions.filter((item) => !coveredDirectSessionIds.has(item.sessionId))
  if (directSessions.length === 0 && snapshot.pipelineRuns.length === 0) {
    return null
  }
  return directSessions.length === snapshot.directSessions.length
    ? snapshot
    : { ...snapshot, directSessions }
}

function waitAbortable(delayMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false)
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => {
      window.clearTimeout(timer)
      resolve(false)
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
    }, delayMs)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Reads `agentSession.updateRecoverySnapshot` with bounded exponential backoff for transient
 * startup/runtime-not-ready errors while settling immediately on success or `method_not_found`.
 */
export async function readUpdateRecoverySnapshotWithRetry(options?: {
  callRpc?: () => Promise<UpdateRecoverySnapshotRpcResponse>
  retryDelaysMs?: readonly number[]
  signal?: AbortSignal
}): Promise<{ available: boolean; snapshot: UpdateRecoverySnapshotView | null }> {
  const callRpc =
    options?.callRpc ??
    (() =>
      callRuntimeRpc<UpdateRecoverySnapshotRpcResponse>(
        LOCAL_TARGET,
        'agentSession.updateRecoverySnapshot',
        {},
        options?.signal ? { signal: options.signal } : {}
      ))
  const delays = options?.retryDelaysMs ?? UPDATE_RECOVERY_RETRY_DELAYS_MS
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (options?.signal?.aborted) {
      return { available: false, snapshot: null }
    }
    try {
      const res = await callRpc()
      return { available: true, snapshot: res?.snapshot ?? null }
    } catch (error) {
      if (options?.signal?.aborted) {
        return { available: false, snapshot: null }
      }
      if (error instanceof RuntimeRpcCallError && error.code === 'method_not_found') {
        return { available: true, snapshot: null }
      }
      const nextDelay = delays[attempt]
      if (nextDelay === undefined) {
        return { available: false, snapshot: null }
      }
      const shouldContinue = await waitAbortable(nextDelay, options?.signal)
      if (!shouldContinue) {
        return { available: false, snapshot: null }
      }
    }
  }
  return { available: false, snapshot: null }
}

function ConnectedPelagoUpdateRecoveryToast({
  snapshot,
  toastId,
  onSnapshotChange
}: {
  snapshot: UpdateRecoverySnapshotView
  toastId: string
  onSnapshotChange: (next: UpdateRecoverySnapshotView | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [resuming, setResuming] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const closeToast = useCallback(() => {
    toast.dismiss(toastId)
  }, [toastId])

  const runResume = useCallback(
    async (payload: { sessionIds?: string[]; runIds?: string[] }) => {
      if (resuming) {
        return
      }
      setResuming(true)
      setErrorMessage(null)
      try {
        const res = await callRuntimeRpc<UpdateRecoveryResumeRpcResponse>(
          LOCAL_TARGET,
          'agentSession.updateRecoveryResume',
          payload
        )
        const resumedCount =
          res.directResults.filter((r) => r.resumed).length +
          res.pipelineResults.filter((r) => r.resumed).length
        const failed = [
          ...res.directResults.filter((r) => !r.resumed),
          ...res.pipelineResults.filter((r) => !r.resumed)
        ]
        onSnapshotChange(res.snapshot)
        if (resumedCount > 0) {
          toast.success(
            t('pelago.updateRecovery.resumedToast', '{{count}} interrupted tasks continue.', {
              count: resumedCount,
              defaultValue_one: '{{count}} interrupted task continues.'
            })
          )
        }
        if (failed.length > 0) {
          setErrorMessage(
            failed[0]?.error ??
              t(
                'pelago.updateRecovery.resumePartialFailed',
                'Some interrupted tasks could not continue on their own. Open them and send a message to go on.'
              )
          )
        }
        if (!res.snapshot) {
          closeToast()
        }
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : t('pelago.updateRecovery.resumeFailed', 'The interrupted tasks could not continue. Open them and send a message to go on.')
        )
      }
      setResuming(false)
    },
    [closeToast, onSnapshotChange, resuming, t]
  )

  const handleDismiss = useCallback(async () => {
    setResuming(true)
    try {
      const res = await callRuntimeRpc<{ ok: true; snapshot: UpdateRecoverySnapshotView | null }>(
        LOCAL_TARGET,
        'agentSession.updateRecoveryDismiss',
        {
          sessionIds: snapshot.directSessions.map((item) => item.sessionId),
          runIds: snapshot.pipelineRuns.map((run) => run.runId)
        }
      )
      onSnapshotChange(res?.snapshot ?? null)
    } catch {
      onSnapshotChange(null)
    }
    setResuming(false)
    closeToast()
  }, [closeToast, onSnapshotChange, snapshot.directSessions, snapshot.pipelineRuns])

  return (
    <div className="w-[var(--width,100%)] max-w-full [@media(max-width:600px)]:w-full">
      <PelagoUpdateRecoveryToast
        snapshot={snapshot}
        resuming={resuming}
        errorMessage={errorMessage}
        onResumeAll={() =>
          void runResume({
            sessionIds: snapshot.directSessions.map((item) => item.sessionId),
            runIds: snapshot.pipelineRuns.map((run) => run.runId)
          })
        }
        onResumeDirect={(sessionId) => void runResume({ sessionIds: [sessionId], runIds: [] })}
        onResumePipeline={(runId) => void runResume({ sessionIds: [], runIds: [runId] })}
        onDismiss={() => void handleDismiss()}
        onClose={closeToast}
      />
    </div>
  )
}

export function PelagoUpdateRecoveryToastHost(): null {
  const runtimeReady = useAppStore((s) => s.workspaceSessionReady || s.settings !== null)
  const localRestartEnabled = useLocalRestartOffersEnabled()
  const localRestartOffer = useNativeChatRestartOffer(
    localRestartEnabled,
    localNativeChatRestartStore
  )
  const localRestartRun = useNativeChatRestartRun(localNativeChatRestartStore)
  const [rawSnapshot, setRawSnapshot] = useState<UpdateRecoverySnapshotView | null>(null)
  const settledRef = useRef(false)
  const toastShownRef = useRef(false)

  useEffect(() => {
    if (settledRef.current) {
      return
    }
    const controller = new AbortController()
    void readUpdateRecoverySnapshotWithRetry({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) {
        return
      }
      if (result.available) {
        settledRef.current = true
        setRawSnapshot(result.snapshot)
      }
    })
    return () => {
      controller.abort()
    }
  }, [runtimeReady])

  const coveredDirectSessionIds = useMemo(
    () =>
      localRestartEnabled
        ? collectCoveredRestartDirectSessionIds(localRestartOffer, localRestartRun)
        : new Set<string>(),
    [localRestartEnabled, localRestartOffer, localRestartRun]
  )

  const visibleSnapshot = useMemo(
    () => dedupeUpdateRecoverySnapshot(rawSnapshot, coveredDirectSessionIds),
    [coveredDirectSessionIds, rawSnapshot]
  )

  useEffect(() => {
    if (!visibleSnapshot) {
      if (toastShownRef.current) {
        toastShownRef.current = false
        toast.dismiss(UPDATE_RECOVERY_TOAST_ID)
      }
      return
    }
    toastShownRef.current = true
    toast.custom(
      () => (
        <ConnectedPelagoUpdateRecoveryToast
          snapshot={visibleSnapshot}
          toastId={UPDATE_RECOVERY_TOAST_ID}
          onSnapshotChange={setRawSnapshot}
        />
      ),
      {
        id: UPDATE_RECOVERY_TOAST_ID,
        duration: Number.POSITIVE_INFINITY
      }
    )
  }, [visibleSnapshot])

  useEffect(() => {
    return () => {
      if (toastShownRef.current) {
        toastShownRef.current = false
        toast.dismiss(UPDATE_RECOVERY_TOAST_ID)
      }
    }
  }, [])

  return null
}
