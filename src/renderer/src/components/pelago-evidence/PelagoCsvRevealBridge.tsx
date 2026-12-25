// Bridge wrapping CsvPagedViewer to scroll & highlight a PendingEditorReveal target row/cell.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Crosshair, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { PendingEditorReveal } from '@/store/slices/editor/types/pending-editor-reveal'

const CSV_GRID_ROW_HEIGHT = 28
const REVEAL_ATTR = 'data-pelago-csv-reveal'

function clearCsvRevealHighlights(root: HTMLElement): void {
  const prev = root.querySelectorAll<HTMLElement>(`[${REVEAL_ATTR}]`)
  for (const el of prev) {
    el.removeAttribute(REVEAL_ATTR)
    el.style.removeProperty('background-color')
    el.style.removeProperty('outline')
    el.style.removeProperty('outline-offset')
  }
}

export function applyCsvPagedRevealToDom(
  root: HTMLElement,
  reveal: PendingEditorReveal
): { scrolled: boolean; highlighted: boolean } {
  const scrollEl = root.querySelector<HTMLElement>('[data-testid="csv-scroll"]')
  if (!scrollEl) {
    return { scrolled: false, highlighted: false }
  }
  const targetRow = Math.max(1, Math.floor(reveal.rowNumber ?? reveal.line))
  const dataRowIdx = Math.max(0, targetRow - 2)
  const targetTop = Math.max(
    0,
    dataRowIdx * CSV_GRID_ROW_HEIGHT - Math.floor(scrollEl.clientHeight / 2) + CSV_GRID_ROW_HEIGHT
  )
  if (Math.abs(scrollEl.scrollTop - targetTop) > CSV_GRID_ROW_HEIGHT) {
    scrollEl.scrollTop = targetTop
  }

  const rowEl = root.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${targetRow}"]`)
  if (!rowEl) {
    return { scrolled: true, highlighted: false }
  }
  clearCsvRevealHighlights(root)
  const isDark = root.ownerDocument.documentElement.classList.contains('dark')
  rowEl.setAttribute(REVEAL_ATTR, 'row')
  rowEl.style.backgroundColor = isDark
    ? 'color-mix(in srgb, var(--markdown-search-match, #facc15) 14%, transparent)'
    : 'color-mix(in srgb, var(--markdown-search-match, #facc15) 20%, transparent)'
  rowEl.style.outline = isDark
    ? '1px solid color-mix(in srgb, var(--annotation-highlight, #fbbf24) 65%, transparent)'
    : '1px solid color-mix(in srgb, var(--annotation-highlight, #f59e0b) 75%, transparent)'
  rowEl.style.outlineOffset = '-1px'

  const needle = reveal.matchedText?.trim().toLowerCase()
  if (needle) {
    const cells = rowEl.querySelectorAll<HTMLElement>('[data-csv-column]')
    for (const cell of cells) {
      if ((cell.textContent ?? '').toLowerCase().includes(needle)) {
        cell.setAttribute(REVEAL_ATTR, 'cell')
        cell.style.backgroundColor = isDark
          ? 'color-mix(in srgb, var(--markdown-search-match, #facc15) 24%, transparent)'
          : 'color-mix(in srgb, var(--markdown-search-match, #facc15) 36%, transparent)'
        cell.style.outline = isDark
          ? '2px solid var(--annotation-highlight, #fbbf24)'
          : '2px solid var(--annotation-highlight, #f59e0b)'
        cell.style.outlineOffset = '-2px'
        break
      }
    }
  }
  return { scrolled: true, highlighted: true }
}

export function PelagoCsvRevealBridge({
  filePath,
  reveal,
  children
}: {
  filePath: string
  reveal: PendingEditorReveal | null
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement>(null)
  const [latched, setLatched] = useState<{
    filePath: string
    reveal: PendingEditorReveal
  } | null>(null)
  const activeReveal = reveal ?? (latched?.filePath === filePath ? latched.reveal : null)

  const jumpToReveal = useCallback(
    (target: PendingEditorReveal) => {
      const root = containerRef.current
      if (!root) {
        return false
      }
      const res = applyCsvPagedRevealToDom(root, target)
      return res.highlighted
    },
    []
  )

  useEffect(() => {
    if (!reveal) {
      return
    }
    const timer = window.setTimeout(() => {
      setLatched({ filePath, reveal })
      if (useAppStore.getState().pendingEditorReveal === reveal) {
        useAppStore.getState().setPendingEditorReveal(null)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [filePath, reveal])

  useEffect(() => {
    const root = containerRef.current
    if (!root || !activeReveal) {
      return
    }
    let settled = jumpToReveal(activeReveal)
    if (settled) {
      return
    }
    let rafId: number | null = null
    let disposed = false
    const cancelRaf = (): void => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId)
        rafId = null
      }
    }
    let observedTarget: HTMLElement =
      root.querySelector<HTMLElement>('[data-testid="csv-scroll"]') ?? root
    const runAttempt = (): void => {
      if (disposed || settled) {
        return
      }
      if (jumpToReveal(activeReveal)) {
        settled = true
        observer.disconnect()
        cancelRaf()
        return
      }
      if (observedTarget === root) {
        const scrollEl = root.querySelector<HTMLElement>('[data-testid="csv-scroll"]')
        if (scrollEl) {
          observer.disconnect()
          observedTarget = scrollEl
          observer.observe(scrollEl, { childList: true, subtree: true })
        }
      }
    }
    const scheduleAttempt = (): void => {
      if (disposed || settled || rafId !== null) {
        return
      }
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = null
          runAttempt()
        })
      } else {
        runAttempt()
      }
    }
    const observer = new MutationObserver(scheduleAttempt)
    observer.observe(observedTarget, { childList: true, subtree: true })
    const fallbackTimer = window.setTimeout(() => {
      runAttempt()
      observer.disconnect()
      cancelRaf()
    }, 3_000)
    return () => {
      disposed = true
      cancelRaf()
      observer.disconnect()
      window.clearTimeout(fallbackTimer)
    }
  }, [activeReveal, jumpToReveal])

  useEffect(() => {
    const root = containerRef.current
    return () => {
      if (root) {
        clearCsvRevealHighlights(root)
      }
    }
  }, [filePath])

  const targetRow = activeReveal ? Math.max(1, Math.floor(activeReveal.rowNumber ?? activeReveal.line)) : null

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col">
      {activeReveal && targetRow !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-annotation-highlight/35 bg-annotation-highlight/10 px-3 py-1 text-3xs text-foreground">
          <div className="flex min-w-0 items-center gap-1.5">
            <Crosshair className="size-3 shrink-0 text-annotation-highlight" aria-hidden />
            <Badge variant="outline">
              <span className="font-mono tabular-nums">
                {activeReveal.columnName ? `R${targetRow} · ${activeReveal.columnName}` : `R${targetRow}`}
              </span>
            </Badge>
            {activeReveal.matchedText ? (
              <span className="truncate font-mono text-muted-foreground">
                {activeReveal.matchedText}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => jumpToReveal(activeReveal)}
            >
              {t('pelago.evidence.scrollToReveal', 'Scroll to row')}
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('pelago.common.dismiss', 'Dismiss')}
              onClick={() => {
                setLatched(null)
                if (containerRef.current) {
                  clearCsvRevealHighlights(containerRef.current)
                }
              }}
            >
              <X className="size-3" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}
