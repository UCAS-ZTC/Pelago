const DRAG_SELECT_THRESHOLD_PX_SQ = 16
const DRAG_TOP_EDGE_PX = 48
const DRAG_UPWARD_TO_EDGE_MIN_PX = 16
const INTERACTIVE_CONTROL_SELECTOR = 'button, a, input, textarea, select, [role="button"]'

export type SelectionSnapshot = readonly [Node, number, Node | null, number]

export type ActiveDragPointer = {
  id: number
  startX: number
  startY: number
  dragged: boolean
  initialSelection: SelectionSnapshot | null
}

export function captureSelectionSnapshot(container: HTMLElement | null): SelectionSnapshot | null {
  const selection = container ? window.getSelection() : null
  if (!container || !selection || selection.isCollapsed || !selection.anchorNode) {
    return null
  }
  return container.contains(selection.anchorNode)
    ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]
    : null
}

export function isSameSelectionSnapshot(
  a: SelectionSnapshot | null,
  b: SelectionSnapshot | null
): boolean {
  if (a === b) {
    return true
  }
  return (
    a !== null && b !== null && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
  )
}

function isInteractiveControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE_CONTROL_SELECTOR) !== null
}

function isInsideHorizontalCodeScroller(
  target: EventTarget | null,
  transcript: HTMLElement
): boolean {
  if (!(target instanceof Element) || !transcript.contains(target)) {
    return false
  }
  for (let el: Element | null = target; el && el !== transcript; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth) {
      continue
    }
    const { overflowX } = getComputedStyle(el)
    if (
      (overflowX === 'auto' || overflowX === 'scroll') &&
      (el.matches('pre, code') || (el === target && el.querySelector('pre, code') !== null))
    ) {
      return true
    }
  }
  return false
}

export function armPointerDragGuard(
  event: React.PointerEvent<HTMLDivElement>,
  transcript: HTMLElement
): ActiveDragPointer | null {
  if (
    event.button !== 0 ||
    transcript.scrollHeight <= transcript.clientHeight ||
    isInteractiveControlTarget(event.target) ||
    isInsideHorizontalCodeScroller(event.target, transcript)
  ) {
    return null
  }
  return {
    id: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    dragged: false,
    initialSelection: captureSelectionSnapshot(transcript)
  }
}

export function shouldDetachForPointerDrag(
  pointer: ActiveDragPointer,
  event: React.PointerEvent<HTMLDivElement>,
  transcript: HTMLElement
): boolean {
  if (transcript.scrollHeight <= transcript.clientHeight) {
    return false
  }
  const dx = event.clientX - pointer.startX
  const dy = event.clientY - pointer.startY
  if (dx * dx + dy * dy < DRAG_SELECT_THRESHOLD_PX_SQ) {
    return false
  }
  const selection = captureSelectionSnapshot(transcript)
  if (selection !== null && !isSameSelectionSnapshot(pointer.initialSelection, selection)) {
    return true
  }
  if (transcript.scrollTop <= 0 || dy >= 0) {
    return false
  }
  const rect = transcript.getBoundingClientRect()
  return (
    event.clientY <= rect.top ||
    (rect.height > 0 &&
      dy <= -DRAG_UPWARD_TO_EDGE_MIN_PX &&
      event.clientY <= rect.top + DRAG_TOP_EDGE_PX)
  )
}
