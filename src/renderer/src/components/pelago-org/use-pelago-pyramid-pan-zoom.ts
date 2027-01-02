// Auto-fit measurement, wheel zoom, Space+drag / middle-mouse panning, and search-jump focus hook for PelagoOrgPyramidStage.
import { useEffect, useRef, useState } from 'react'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoOrgSearchJumpTarget } from './pelago-org-panel-state'

export const PYRAMID_AUTO_FIT_MIN_ZOOM = 0.55

/** An employee's settings beside the chart leave the chart to be worked in. */
const DRAWER_BESIDE_CHART = '[data-employee-drawer="docked"]'

const SPACE_PAN_BLOCKED_SELECTOR =
  'input, textarea, select, [contenteditable="true"], button, a, summary, [role="button"], [role="switch"], [role="checkbox"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"]'

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  return Boolean(target.closest(SPACE_PAN_BLOCKED_SELECTOR))
}

function findNode(
  viewportEl: HTMLElement,
  kind: PelagoOrgSearchJumpTarget['kind'],
  id: string
): HTMLElement | null {
  const attr = kind === 'bot' ? 'data-pelago-org-bot-node' : 'data-pelago-org-dept-node'
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(id)
      : id.replace(/["\\]/g, '\\$&')
  return viewportEl.querySelector<HTMLElement>(`[${attr}="${escaped}"]`)
}

function findDeptInTree(
  roots: readonly DepartmentTreeNode[],
  deptId: string
): PelagoDepartmentRecord | null {
  for (const node of roots) {
    if (node.department.deptId === deptId) {
      return node.department
    }
    const found = findDeptInTree(node.children, deptId)
    if (found) {
      return found
    }
  }
  return null
}

export function usePelagoPyramidPanZoom({
  zoom,
  autoFit,
  fitSeq,
  hasBranches,
  deptRoots,
  selectedJump,
  selectedBotId,
  onZoomChange,
  onAutoFitZoom,
  onSelectBot,
  onSelectDept
}: {
  zoom: number
  autoFit: boolean
  fitSeq: number
  hasBranches: boolean
  deptRoots: readonly DepartmentTreeNode[]
  selectedJump: PelagoOrgSearchJumpTarget | null
  /** The employee whose settings are open. */
  selectedBotId: string | null
  onZoomChange: (updater: (z: number) => number) => void
  onAutoFitZoom: (next: number) => void
  onSelectBot: (botId: string) => void
  onSelectDept: (dept: PelagoDepartmentRecord) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  const panRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(
    null
  )
  const spaceHeldRef = useRef(false)
  const [panning, setPanning] = useState(false)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const lastJumpNonceRef = useRef<number | null>(null)
  const selectBotRef = useRef(onSelectBot)
  const selectDeptRef = useRef(onSelectDept)
  const deptRootsRef = useRef(deptRoots)
  useEffect(() => {
    selectBotRef.current = onSelectBot
    selectDeptRef.current = onSelectDept
    deptRootsRef.current = deptRoots
  }, [deptRoots, onSelectBot, onSelectDept])

  useEffect(() => {
    if (!autoFit) {
      return
    }
    const viewportEl = viewportRef.current
    const contentEl = contentRef.current
    if (!viewportEl || !contentEl) {
      return
    }
    let rafId = 0
    const measure = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        const naturalW = contentEl.offsetWidth
        const naturalH = contentEl.offsetHeight
        if (naturalW <= 0 || naturalH <= 0) {
          return
        }
        const availW = Math.max(200, viewportEl.clientWidth - 48)
        const availH = Math.max(200, viewportEl.clientHeight - 56)
        const maxScale = hasBranches ? 1.25 : 1.2
        const raw = Math.min(availW / naturalW, availH / naturalH)
        const clamped = Math.min(maxScale, Math.max(PYRAMID_AUTO_FIT_MIN_ZOOM, raw))
        const next = Math.floor(clamped * 100) / 100
        if (Math.abs(next - zoomRef.current) >= 0.02) {
          onAutoFitZoom(next)
        }
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewportEl)
    observer.observe(contentEl)
    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [autoFit, fitSeq, hasBranches, onAutoFitZoom])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) {
      return
    }
    const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
    const handleWheel = (event: WheelEvent) => {
      if ((event.ctrlKey || (isMac && event.metaKey)) && event.deltaY !== 0) {
        event.preventDefault()
        onZoomChange((z) =>
          Math.min(1.4, Math.max(0.35, +(z + (event.deltaY < 0 ? 0.08 : -0.08)).toFixed(2)))
        )
      }
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [onZoomChange])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space' ||
        event.repeat ||
        hasVisibleOverlay({ ignoreSelector: DRAWER_BESIDE_CHART }) ||
        isEditableElement(event.target) ||
        isEditableElement(document.activeElement)
      ) {
        return
      }
      const viewportEl = viewportRef.current
      if (viewportEl && (viewportEl.contains(document.activeElement) || viewportEl.matches(':hover'))) {
        event.preventDefault()
        spaceHeldRef.current = true
        setSpaceHeld(true)
      }
    }
    const releaseSpace = () => {
      if (!spaceHeldRef.current) {
        return
      }
      spaceHeldRef.current = false
      setSpaceHeld(false)
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        releaseSpace()
      }
    }
    const stopPan = () => {
      panRef.current = null
      setPanning(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', releaseSpace)
    window.addEventListener('dragstart', stopPan)
    window.addEventListener('dragend', stopPan)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', releaseSpace)
      window.removeEventListener('dragstart', stopPan)
      window.removeEventListener('dragend', stopPan)
    }
  }, [])

  useEffect(() => {
    if (!panning) {
      return
    }
    const handleWindowMouseMove = (event: MouseEvent) => {
      if (panRef.current && viewportRef.current) {
        viewportRef.current.scrollLeft =
          panRef.current.scrollLeft - (event.clientX - panRef.current.x)
        viewportRef.current.scrollTop =
          panRef.current.scrollTop - (event.clientY - panRef.current.y)
      }
    }
    const handleWindowMouseUp = () => {
      panRef.current = null
      setPanning(false)
    }
    window.addEventListener('mousemove', handleWindowMouseMove)
    window.addEventListener('mouseup', handleWindowMouseUp)
    window.addEventListener('blur', handleWindowMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove)
      window.removeEventListener('mouseup', handleWindowMouseUp)
      window.removeEventListener('blur', handleWindowMouseUp)
    }
  }, [panning])

  // The chart gives way to the open settings: the employee they are about stays in view, at every width and zoom.
  useEffect(() => {
    const viewportEl = viewportRef.current
    if (!selectedBotId || !viewportEl) {
      return
    }
    let rafId = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() =>
        findNode(viewportEl, 'bot', selectedBotId)?.scrollIntoView({
          block: 'nearest',
          inline: 'nearest'
        })
      )
    })
    observer.observe(viewportEl)
    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [selectedBotId, zoom])

  useEffect(() => {
    if (!selectedJump || lastJumpNonceRef.current === selectedJump.nonce) {
      return
    }
    lastJumpNonceRef.current = selectedJump.nonce
    const rafId = requestAnimationFrame(() => {
      const viewportEl = viewportRef.current
      if (!viewportEl) {
        return
      }
      const matchEl = findNode(viewportEl, selectedJump.kind, selectedJump.id)
      if (matchEl) {
        matchEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })
        const focusable = matchEl.matches('button')
          ? matchEl
          : matchEl.querySelector<HTMLElement>('button')
        focusable?.focus({ preventScroll: true })
      }
      if (selectedJump.kind === 'bot') {
        selectBotRef.current(selectedJump.id)
      } else {
        const dept = findDeptInTree(deptRootsRef.current, selectedJump.id)
        if (dept) {
          selectDeptRef.current(dept)
        }
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [selectedJump])

  const handleViewportMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!viewportRef.current) {
      return
    }
    const isMiddle = event.button === 1
    const isSpacePan = event.button === 0 && spaceHeldRef.current
    if (!isMiddle && event.button !== 0) {
      return
    }
    if (!isMiddle && !isSpacePan) {
      const targetEl = event.target instanceof Element ? event.target : null
      if (targetEl?.closest('button, a, input, select, textarea, [draggable="true"]')) {
        return
      }
    } else {
      event.preventDefault()
    }
    panRef.current = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: viewportRef.current.scrollLeft,
      scrollTop: viewportRef.current.scrollTop
    }
    setPanning(true)
  }

  return {
    viewportRef,
    contentRef,
    panning,
    spaceHeld,
    handleViewportMouseDown
  }
}
