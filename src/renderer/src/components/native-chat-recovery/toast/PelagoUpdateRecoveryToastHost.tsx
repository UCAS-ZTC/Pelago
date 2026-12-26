// Startup host polling the update-quit recovery snapshot RPC and showing a non-intrusive resume toast (W0-04).
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  PelagoUpdateRecoveryToast,
  type UpdateRecoverySnapshotView
} from './PelagoUpdateRecoveryToast'

const UPDATE_RECOVERY_TOAST_ID = 'pelago:update-quit-recovery'
const LOCAL_TARGET = { kind: 'local' as const }

type UpdateRecoveryResumeRpcResponse = {
  directResults: { sessionId: string; resumed: boolean; error?: string }[]
  pipelineResults: { runId: string; resumed: boolean; error?: string }[]
  snapshot: UpdateRecoverySnapshotView | null
}

function ConnectedPelagoUpdateRecoveryToast({
  initialSnapshot,
  toastId
}: {
  initialSnapshot: UpdateRecoverySnapshotView
  toastId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<UpdateRecoverySnapshotView | null>(initialSnapshot)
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
        setSnapshot(res.snapshot)
        if (resumedCount > 0) {
          toast.success(
            t('pelago.updateRecovery.resumedToast', 'Resumed {{count}} interrupted tasks.', {
              count: resumedCount,
              defaultValue_one: 'Resumed {{count}} interrupted task.'
            })
          )
        }
        if (failed.length > 0) {
          setErrorMessage(
            failed[0]?.error ??
              t(
                'pelago.updateRecovery.resumePartialFailed',
                'Some interrupted tasks could not be resumed automatically.'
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
            : t('pelago.updateRecovery.resumeFailed', 'Failed to resume interrupted tasks.')
        )
      } finally {
        setResuming(false)
      }
    },
    [closeToast, resuming, t]
  )

  const handleDismiss = useCallback(async () => {
    setResuming(true)
    try {
      await callRuntimeRpc(LOCAL_TARGET, 'agentSession.updateRecoveryDismiss', {})
    } catch {
      // Best-effort dismissal; still close the toast.
    } finally {
      setResuming(false)
      setSnapshot(null)
      closeToast()
    }
  }, [closeToast])

  if (!snapshot) {
    return null
  }

  return (
    <div className="w-[var(--width,100%)] max-w-full [@media(max-width:600px)]:w-full">
      <PelagoUpdateRecoveryToast
        snapshot={snapshot}
        resuming={resuming}
        errorMessage={errorMessage}
        onResumeAll={() => void runResume({})}
        onResumeDirect={(sessionId) => void runResume({ sessionIds: [sessionId] })}
        onResumePipeline={(runId) => void runResume({ runIds: [runId] })}
        onDismiss={() => void handleDismiss()}
        onClose={closeToast}
      />
    </div>
  )
}

export function PelagoUpdateRecoveryToastHost(): null {
  useEffect(() => {
    let cancelled = false
    void callRuntimeRpc<{ snapshot: UpdateRecoverySnapshotView | null }>(
      LOCAL_TARGET,
      'agentSession.updateRecoverySnapshot',
      {}
    )
      .then((res) => {
        if (cancelled || !res?.snapshot) {
          return
        }
        const { snapshot } = res
        if (snapshot.directSessions.length === 0 && snapshot.pipelineRuns.length === 0) {
          return
        }
        toast.custom(
          () => (
            <ConnectedPelagoUpdateRecoveryToast
              initialSnapshot={snapshot}
              toastId={UPDATE_RECOVERY_TOAST_ID}
            />
          ),
          {
            id: UPDATE_RECOVERY_TOAST_ID,
            duration: Number.POSITIVE_INFINITY
          }
        )
      })
      .catch(() => {
        // Older or headless runtimes without this method silently skip.
      })
    return () => {
      cancelled = true
    }
  }, [])
  return null
}
