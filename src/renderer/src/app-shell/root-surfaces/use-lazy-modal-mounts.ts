import { useEffect, useRef, useState } from 'react'
import {
  hasInactiveEphemeralLazyModal,
  isLazyModalId,
  pruneInactiveEphemeralLazyModalIds,
  resolveMountedLazyModalIds,
  type LazyModalId
} from '../../lazy-modal-mount-state'
import { useAppStore } from '../../store/index'

// Clears past 300ms close lingers and double-rAF return-focus handoffs before tearing down quick pickers.
const EPHEMERAL_MODAL_UNMOUNT_DELAY_MS = 600

export function useLazyModalMounts(): {
  mountedLazyModalIds: ReadonlySet<LazyModalId>
  shouldMountAddRepoDialog: boolean
} {
  const activeModal = useAppStore((s) => s.activeModal)
  const [mountedLazyModalIds, setMountedLazyModalIds] = useState<ReadonlySet<LazyModalId>>(
    () => new Set()
  )
  const [shouldMountAddRepoDialog, setShouldMountAddRepoDialog] = useState(false)
  const unmountAddRepoDialogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const unmountLazyModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (activeModal === 'add-repo') {
      if (unmountAddRepoDialogTimerRef.current) {
        clearTimeout(unmountAddRepoDialogTimerRef.current)
        unmountAddRepoDialogTimerRef.current = null
      }
      setShouldMountAddRepoDialog(true)
      return
    }
    if (shouldMountAddRepoDialog && !unmountAddRepoDialogTimerRef.current) {
      // Let AddRepo’s closed render abort cloning before unmounting its remote subscriptions.
      unmountAddRepoDialogTimerRef.current = setTimeout(() => {
        setShouldMountAddRepoDialog(false)
        unmountAddRepoDialogTimerRef.current = null
      }, 0)
    }
    return () => {
      if (unmountAddRepoDialogTimerRef.current) {
        clearTimeout(unmountAddRepoDialogTimerRef.current)
        unmountAddRepoDialogTimerRef.current = null
      }
    }
  }, [activeModal, shouldMountAddRepoDialog])

  useEffect(() => {
    if (unmountLazyModalTimerRef.current) {
      clearTimeout(unmountLazyModalTimerRef.current)
      unmountLazyModalTimerRef.current = null
    }
    const nextMounted = isLazyModalId(activeModal)
      ? resolveMountedLazyModalIds(activeModal, mountedLazyModalIds)
      : mountedLazyModalIds
    if (nextMounted !== mountedLazyModalIds) {
      setMountedLazyModalIds(nextMounted)
    }
    if (hasInactiveEphemeralLazyModal(activeModal, nextMounted)) {
      unmountLazyModalTimerRef.current = setTimeout(() => {
        setMountedLazyModalIds((prev) => pruneInactiveEphemeralLazyModalIds(activeModal, prev))
        unmountLazyModalTimerRef.current = null
      }, EPHEMERAL_MODAL_UNMOUNT_DELAY_MS)
    }
    return () => {
      if (unmountLazyModalTimerRef.current) {
        clearTimeout(unmountLazyModalTimerRef.current)
        unmountLazyModalTimerRef.current = null
      }
    }
  }, [activeModal, mountedLazyModalIds])

  // Render an opening lazy modal on the very first frame without waiting for the effect tick.
  const effectiveMountedLazyModalIds = isLazyModalId(activeModal)
    ? resolveMountedLazyModalIds(activeModal, mountedLazyModalIds)
    : mountedLazyModalIds

  return { mountedLazyModalIds: effectiveMountedLazyModalIds, shouldMountAddRepoDialog }
}
