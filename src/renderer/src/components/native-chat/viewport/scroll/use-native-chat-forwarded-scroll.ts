import { useCallback, useEffect, useRef } from 'react'
import {
  geometryOf,
  hasMeasurableViewport,
  isNearBottom,
  NATIVE_CHAT_FOLLOW_REARM_PX,
  readerGestureDirection,
  type ReaderGesture,
  type ScrollGeometry
} from './native-chat-autoscroll'
import {
  captureSelectionSnapshot,
  isSameSelectionSnapshot,
  type SelectionSnapshot
} from './native-chat-pointer-scroll-guard'

const MATERIAL_UPWARD_SCROLL_PX = 16

/** Tracks cross-frame forwarded scroll gestures so an upward reader gesture can break follow-end cleanly. */
export function useNativeChatForwardedScroll({
  scrollRef,
  isVisibleRef,
  followingRef,
  previousGeometryRef,
  isAlignPending,
  performApplicationScroll,
  scrollToEnd,
  reconcileReaderScroll,
  readerLeavesEnd
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  isVisibleRef: React.RefObject<boolean>
  followingRef: React.RefObject<boolean>
  previousGeometryRef: React.RefObject<ScrollGeometry | null>
  isAlignPending: () => boolean
  performApplicationScroll: (write: () => void) => void
  scrollToEnd: () => void
  reconcileReaderScroll: (isTakingOver: boolean) => void
  readerLeavesEnd: () => void
}) {
  const forwardedInputRef = useRef(false)
  const forwardedMovementRef = useRef(false)
  const deferredPinRef = useRef(false)
  const pointerDownInsideRef = useRef(false)
  const pointerDownSelectionRef = useRef<SelectionSnapshot | null>(null)
  const upwardDriftPxRef = useRef(0)
  const forwardedFrameRef = useRef<number | null>(null)
  const cancelForwardedTimer = useCallback(() => {
    if (forwardedFrameRef.current !== null) {
      window.cancelAnimationFrame(forwardedFrameRef.current)
      forwardedFrameRef.current = null
    }
  }, [])
  const clearForwardedScroll = useCallback(() => {
    forwardedInputRef.current = false
    forwardedMovementRef.current = false
    deferredPinRef.current = false
    pointerDownInsideRef.current = false
    pointerDownSelectionRef.current = null
    upwardDriftPxRef.current = 0
    cancelForwardedTimer()
  }, [cancelForwardedTimer])
  const invalidateForwardedGesture = useCallback(() => {
    forwardedInputRef.current = false
    forwardedMovementRef.current = false
    upwardDriftPxRef.current = 0
    // A cancelled gesture still owes the following reader any growth held for it.
    if (!deferredPinRef.current) {
      cancelForwardedTimer()
    }
  }, [cancelForwardedTimer])
  const expireForwardedScroll = useCallback(
    (reset = false) => {
      if (reset) {
        cancelForwardedTimer()
      }
      if (forwardedFrameRef.current === null) {
        // A scroll and its cross-frame input report may arrive in either order.
        forwardedFrameRef.current = window.requestAnimationFrame(() => {
          forwardedFrameRef.current = window.requestAnimationFrame(() => {
            if (pointerDownInsideRef.current) {
              forwardedFrameRef.current = null
              return
            }
            const resumePin = deferredPinRef.current && followingRef.current
            clearForwardedScroll()
            if (resumePin && isVisibleRef.current && hasMeasurableViewport(scrollRef.current)) {
              performApplicationScroll(scrollToEnd)
            }
          })
        })
      }
    },
    [
      cancelForwardedTimer,
      clearForwardedScroll,
      followingRef,
      isVisibleRef,
      performApplicationScroll,
      scrollRef,
      scrollToEnd
    ]
  )
  useEffect(() => clearForwardedScroll, [clearForwardedScroll])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const element = scrollRef.current
      if (
        !element ||
        !(event.target instanceof Node) ||
        !element.contains(event.target) ||
        (event.button !== 0 && event.button !== 1)
      ) {
        return
      }
      pointerDownInsideRef.current = true
      pointerDownSelectionRef.current = captureSelectionSnapshot(element)
      if (
        event.button === 1 &&
        followingRef.current &&
        element.scrollTop > 0 &&
        !(event.target instanceof Element && event.target.closest('a, button'))
      ) {
        clearForwardedScroll()
        readerLeavesEnd()
      }
    }
    const onPointerEnd = (): void => {
      if (!pointerDownInsideRef.current) {
        return
      }
      const initialSelection = pointerDownSelectionRef.current
      pointerDownInsideRef.current = false
      pointerDownSelectionRef.current = null
      const element = scrollRef.current
      const currentSelection = captureSelectionSnapshot(element)
      if (
        followingRef.current &&
        element !== null &&
        element.scrollHeight > element.clientHeight &&
        currentSelection !== null &&
        !isSameSelectionSnapshot(initialSelection, currentSelection)
      ) {
        clearForwardedScroll()
        readerLeavesEnd()
        return
      }
      if (forwardedInputRef.current || forwardedMovementRef.current) {
        expireForwardedScroll(true)
        return
      }
      if (deferredPinRef.current && followingRef.current) {
        deferredPinRef.current = false
        if (isVisibleRef.current && hasMeasurableViewport(element)) {
          performApplicationScroll(scrollToEnd)
        }
      }
    }
    const onPointerMove = (event: PointerEvent): void => {
      if (pointerDownInsideRef.current && event.buttons === 0) {
        onPointerEnd()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    window.addEventListener('blur', onPointerEnd)
    return () => {
      pointerDownInsideRef.current = false
      pointerDownSelectionRef.current = null
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      window.removeEventListener('blur', onPointerEnd)
    }
  }, [
    clearForwardedScroll,
    expireForwardedScroll,
    followingRef,
    isVisibleRef,
    performApplicationScroll,
    readerLeavesEnd,
    scrollRef,
    scrollToEnd
  ])

  const observeForwardedMovement = useCallback(
    (geometry: ScrollGeometry, programmatic: boolean) => {
      const previous = previousGeometryRef.current
      if (!followingRef.current) {
        clearForwardedScroll()
        return
      }
      if (programmatic || isAlignPending()) {
        invalidateForwardedGesture()
        return
      }
      if (
        !previous ||
        geometry.scrollHeight - geometry.clientHeight <
          previous.scrollHeight - previous.clientHeight
      ) {
        return
      }
      if (
        geometry.scrollTop < previous.scrollTop &&
        !isNearBottom(geometry, NATIVE_CHAT_FOLLOW_REARM_PX)
      ) {
        forwardedMovementRef.current = true
        upwardDriftPxRef.current += previous.scrollTop - geometry.scrollTop
        if (
          forwardedInputRef.current ||
          (pointerDownInsideRef.current && upwardDriftPxRef.current >= MATERIAL_UPWARD_SCROLL_PX)
        ) {
          clearForwardedScroll()
          readerLeavesEnd()
          return
        }
        expireForwardedScroll(true)
      } else if (geometry.scrollTop > previous.scrollTop) {
        invalidateForwardedGesture()
      }
    },
    [
      clearForwardedScroll,
      expireForwardedScroll,
      followingRef,
      invalidateForwardedGesture,
      isAlignPending,
      previousGeometryRef,
      readerLeavesEnd
    ]
  )

  const forwardedGesture = useCallback(
    (gesture: ReaderGesture) => {
      const element = scrollRef.current
      if (!followingRef.current || !isVisibleRef.current || !hasMeasurableViewport(element)) {
        clearForwardedScroll()
        return
      }
      if (gesture.kind !== 'touch-drag' && readerGestureDirection(gesture) >= 0) {
        invalidateForwardedGesture()
        return
      }
      forwardedInputRef.current = true
      expireForwardedScroll()
      if (
        forwardedMovementRef.current &&
        !isNearBottom(geometryOf(element), NATIVE_CHAT_FOLLOW_REARM_PX)
      ) {
        clearForwardedScroll()
        readerLeavesEnd()
      } else {
        forwardedMovementRef.current = false
        reconcileReaderScroll(true)
      }
    },
    [
      clearForwardedScroll,
      expireForwardedScroll,
      followingRef,
      invalidateForwardedGesture,
      isVisibleRef,
      readerLeavesEnd,
      reconcileReaderScroll,
      scrollRef
    ]
  )

  const deferPinIfForwarding = useCallback((): boolean => {
    if (pointerDownInsideRef.current || forwardedInputRef.current || forwardedMovementRef.current) {
      deferredPinRef.current = true
      return true
    }
    return false
  }, [])

  return {
    clearForwardedScroll,
    observeForwardedMovement,
    forwardedGesture,
    deferPinIfForwarding
  }
}
