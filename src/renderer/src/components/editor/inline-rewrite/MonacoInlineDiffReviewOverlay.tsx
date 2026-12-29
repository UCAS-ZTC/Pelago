import { useEffect, useMemo, useRef } from 'react'
import type { editor } from 'monaco-editor'
import { ArrowDown, ArrowUp, Check, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import {
  clampMonacoLineNumber,
  getLiveMonacoModelLineCount,
  safeMonacoLineMaxColumn
} from '../monaco/monaco-view-state-persistence'
import type { InlineRewriteHunk } from './inline-rewrite-diff'

type MonacoInlineDiffReviewOverlayProps = {
  editor: editor.IStandaloneCodeEditor | null
  hunks: readonly InlineRewriteHunk[]
  activeHunkIndex: number
  streaming: boolean
  onAcceptHunk: (hunkId: string) => void
  onRejectHunk: (hunkId: string) => void
  onAcceptAll: () => void
  onRejectAll: () => void
  onNavigateHunk: (direction: 'prev' | 'next') => void
}

function createDeletedZoneNode(
  lines: readonly string[],
  lineHeight: number,
  fontFamily: string,
  fontSize: number,
  contentLeft: number
): HTMLDivElement {
  const root = document.createElement('div')
  root.className = 'pelago-inline-rewrite-deleted-zone'
  root.style.width = '100%'
  root.style.fontFamily = fontFamily
  root.style.fontSize = `${fontSize}px`
  root.style.lineHeight = `${lineHeight}px`
  root.style.overflow = 'hidden'
  root.style.pointerEvents = 'none'
  for (const line of lines) {
    const row = document.createElement('div')
    row.className = 'pelago-inline-rewrite-deleted-line'
    row.style.height = `${lineHeight}px`
    row.style.lineHeight = `${lineHeight}px`
    row.style.paddingLeft = `${Math.max(12, contentLeft)}px`
    row.style.whiteSpace = 'pre'
    row.textContent = line.length > 0 ? line : ' '
    root.appendChild(row)
  }
  return root
}

function createHunkActionBarNode(params: {
  acceptLabel: string
  rejectLabel: string
  maxHeightPx: number
  onAccept: () => void
  onReject: () => void
}): HTMLDivElement {
  const bar = document.createElement('div')
  bar.dataset.pelagoInlineHunkBar = 'true'
  bar.style.height = `${params.maxHeightPx}px`
  bar.style.maxHeight = `${params.maxHeightPx}px`
  bar.className =
    'flex items-center gap-1 rounded-md border border-border bg-popover/95 px-1.5 py-0 text-2xs leading-none text-popover-foreground shadow-floating'
  bar.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })

  const acceptBtn = document.createElement('button')
  acceptBtn.type = 'button'
  acceptBtn.dataset.inlineRewriteAction = 'accept'
  acceptBtn.className =
    'inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[color:var(--git-decoration-added)] hover:bg-accent'
  acceptBtn.textContent = params.acceptLabel
  acceptBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    params.onAccept()
  })

  const rejectBtn = document.createElement('button')
  rejectBtn.type = 'button'
  rejectBtn.dataset.inlineRewriteAction = 'reject'
  rejectBtn.className =
    'inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[color:var(--git-decoration-deleted)] hover:bg-accent'
  rejectBtn.textContent = params.rejectLabel
  rejectBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    params.onReject()
  })

  bar.append(acceptBtn, rejectBtn)
  return bar
}

export function MonacoInlineDiffReviewOverlay({
  editor: mountedEditor,
  hunks,
  activeHunkIndex,
  streaming,
  onAcceptHunk,
  onRejectHunk,
  onAcceptAll,
  onRejectAll,
  onNavigateHunk
}: MonacoInlineDiffReviewOverlayProps): React.JSX.Element | null {
  const t = useTranslate()
  const acceptLabel = t('pelago.inlineRewrite.accept', 'Accept')
  const rejectLabel = t('pelago.inlineRewrite.reject', 'Reject')

  const pendingHunks = useMemo(
    () => hunks.filter((hunk) => hunk.status === 'pending'),
    [hunks]
  )

  const callbacksRef = useRef({ onAcceptHunk, onRejectHunk })
  useEffect(() => {
    callbacksRef.current = { onAcceptHunk, onRejectHunk }
  }, [onAcceptHunk, onRejectHunk])

  useEffect(() => {
    if (!mountedEditor || pendingHunks.length === 0) {
      return
    }
    const model = mountedEditor.getModel()
    const maxLine = getLiveMonacoModelLineCount(model)
    if (!model || maxLine < 1) {
      return
    }
    const decorations = mountedEditor.createDecorationsCollection(
      pendingHunks.flatMap((hunk, index) => {
        if (hunk.newLines.length === 0) {
          return []
        }
        const startLine = clampMonacoLineNumber(model, hunk.newStartLine)
        const rawEndLine = clampMonacoLineNumber(model, hunk.newEndLine)
        if (startLine === null || rawEndLine === null) {
          return []
        }
        const endLine = Math.max(startLine, rawEndLine)
        const isActive = index === activeHunkIndex
        return [
          {
            range: new monaco.Range(startLine, 1, endLine, safeMonacoLineMaxColumn(model, endLine)),
            options: {
              isWholeLine: true,
              className: isActive
                ? 'pelago-inline-rewrite-active-line'
                : 'pelago-inline-rewrite-added-line',
              linesDecorationsClassName: 'pelago-inline-rewrite-added-gutter'
            }
          }
        ]
      })
    )

    const lineHeight = mountedEditor.getOption(monaco.editor.EditorOption.lineHeight) || 20
    const fontFamily = mountedEditor.getOption(monaco.editor.EditorOption.fontFamily) || 'monospace'
    const fontSize = mountedEditor.getOption(monaco.editor.EditorOption.fontSize) || 13
    const contentLeft = mountedEditor.getLayoutInfo().contentLeft

    const zoneIds: string[] = []
    mountedEditor.changeViewZones((accessor) => {
      for (const hunk of pendingHunks) {
        if (hunk.originalLines.length > 0) {
          const domNode = createDeletedZoneNode(
            hunk.originalLines,
            lineHeight,
            fontFamily,
            fontSize,
            contentLeft
          )
          const rawAfter = Number.isFinite(hunk.afterLineNumber)
            ? Math.trunc(hunk.afterLineNumber)
            : 0
          const id = accessor.addZone({
            afterLineNumber: Math.max(0, Math.min(rawAfter, maxLine)),
            heightInLines: hunk.originalLines.length,
            domNode
          })
          zoneIds.push(id)
        } else if (!streaming) {
          const anchorLine = clampMonacoLineNumber(
            model,
            hunk.newLines.length > 0 ? hunk.newStartLine : hunk.afterLineNumber + 1
          )
          if (anchorLine === 1) {
            const spacerNode = document.createElement('div')
            spacerNode.className = 'pelago-inline-rewrite-action-spacer'
            spacerNode.style.pointerEvents = 'none'
            const spacerId = accessor.addZone({
              afterLineNumber: 0,
              heightInLines: 1,
              domNode: spacerNode
            })
            zoneIds.push(spacerId)
          }
        }
      }
    })

    const widgets: editor.IContentWidget[] = []
    if (!streaming) {
      const contentWidth = mountedEditor.getLayoutInfo().contentWidth || 600
      const fontInfo = mountedEditor.getOption(monaco.editor.EditorOption.fontInfo)
      const charWidth =
        fontInfo && typeof fontInfo.typicalHalfwidthCharacterWidth === 'number' && fontInfo.typicalHalfwidthCharacterWidth > 0
          ? fontInfo.typicalHalfwidthCharacterWidth
          : 8
      const maxVisibleCol = Math.max(12, Math.floor((contentWidth - 150) / charWidth))
      const maxBarHeightPx = Math.max(16, lineHeight - 2)
      const preference = [
        monaco.editor.ContentWidgetPositionPreference.ABOVE,
        monaco.editor.ContentWidgetPositionPreference.BELOW
      ]
      for (const hunk of pendingHunks) {
        const rawAnchor = hunk.newLines.length > 0 ? hunk.newStartLine : hunk.afterLineNumber + 1
        const anchorLine = clampMonacoLineNumber(model, rawAnchor)
        if (anchorLine === null) {
          continue
        }
        const domNode = createHunkActionBarNode({
          acceptLabel,
          rejectLabel,
          maxHeightPx: maxBarHeightPx,
          onAccept: () => callbacksRef.current.onAcceptHunk(hunk.id),
          onReject: () => callbacksRef.current.onRejectHunk(hunk.id)
        })
        const widget: editor.IContentWidget = {
          allowEditorOverflow: true,
          suppressMouseDown: false,
          getId: () => `pelago.inlineRewrite.hunk.${hunk.id}`,
          getDomNode: () => domNode,
          getPosition: () => {
            const liveModel = mountedEditor.getModel()
            const liveLine = clampMonacoLineNumber(liveModel, rawAnchor)
            if (!liveModel || liveLine === null) {
              return null
            }
            const liveEndCol = safeMonacoLineMaxColumn(liveModel, liveLine)
            const liveCol = Math.max(2, Math.min(liveEndCol, maxVisibleCol))
            return {
              position: { lineNumber: liveLine, column: liveCol },
              preference
            }
          }
        }
        widgets.push(widget)
        mountedEditor.addContentWidget(widget)
      }
    }

    return () => {
      try {
        decorations.clear()
      } catch {
        // Editor or model may already be disposed during rapid tab switching.
      }
      if (zoneIds.length > 0) {
        try {
          mountedEditor.changeViewZones((accessor) => {
            for (const id of zoneIds) {
              accessor.removeZone(id)
            }
          })
        } catch {
          // Ignore disposed editor cleanup errors.
        }
      }
      for (const widget of widgets) {
        try {
          mountedEditor.removeContentWidget(widget)
        } catch {
          // Ignore disposed editor cleanup errors.
        }
      }
    }
  }, [acceptLabel, activeHunkIndex, mountedEditor, pendingHunks, rejectLabel, streaming])

  if (pendingHunks.length === 0) {
    return null
  }

  const displayIndex = Math.min(activeHunkIndex, pendingHunks.length - 1) + 1

  return (
    <div
      data-slot="pelago-inline-rewrite-review-bar"
      onMouseDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-1 rounded-lg border border-border bg-popover/95 px-2 py-1 text-xs text-popover-foreground shadow-floating backdrop-blur-sm"
    >
      <Button
        type="button"
        size="xs"
        variant="default"
        className="shrink-0 whitespace-nowrap"
        disabled={streaming}
        onClick={onAcceptAll}
      >
        <Check className="size-3" aria-hidden />
        <span>{t('pelago.inlineRewrite.acceptAll', 'Accept All')}</span>
      </Button>
      <Button
        type="button"
        size="xs"
        variant="outline"
        className="shrink-0 whitespace-nowrap"
        onClick={onRejectAll}
      >
        <RotateCcw className="size-3" aria-hidden />
        <span>{t('pelago.inlineRewrite.rejectAll', 'Reject All')}</span>
      </Button>
      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="shrink-0 whitespace-nowrap"
        disabled={pendingHunks.length <= 1}
        aria-label={t('pelago.inlineRewrite.prevHunk', 'Prev')}
        onClick={() => onNavigateHunk('prev')}
      >
        <ArrowUp className="size-3" aria-hidden />
        <span>{t('pelago.inlineRewrite.prevHunk', 'Prev')}</span>
      </Button>
      <span className="shrink-0 whitespace-nowrap px-1 font-mono text-2xs text-muted-foreground tabular-nums">
        {t('pelago.inlineRewrite.hunkCounter', '{{current}} / {{total}}', {
          current: displayIndex,
          total: pendingHunks.length
        })}
      </span>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="shrink-0 whitespace-nowrap"
        disabled={pendingHunks.length <= 1}
        aria-label={t('pelago.inlineRewrite.nextHunk', 'Next')}
        onClick={() => onNavigateHunk('next')}
      >
        <span>{t('pelago.inlineRewrite.nextHunk', 'Next')}</span>
        <ArrowDown className="size-3" aria-hidden />
      </Button>
    </div>
  )
}
