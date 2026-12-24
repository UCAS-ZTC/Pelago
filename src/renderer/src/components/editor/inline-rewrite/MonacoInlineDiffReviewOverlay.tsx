import { useEffect, useMemo, useRef } from 'react'
import type { editor } from 'monaco-editor'
import { ArrowDown, ArrowUp, Check, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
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
  offsetLeft: boolean
  onAccept: () => void
  onReject: () => void
}): HTMLDivElement {
  const bar = document.createElement('div')
  bar.className = params.offsetLeft
    ? 'ml-3 flex items-center gap-1 rounded-md border border-border bg-popover/95 px-1.5 py-0.5 text-2xs text-popover-foreground shadow-floating'
    : 'flex items-center gap-1 rounded-md border border-border bg-popover/95 px-1.5 py-0.5 text-2xs text-popover-foreground shadow-floating'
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
  const acceptLabel = t('pelago.inlineRewrite.accept', '采纳')
  const rejectLabel = t('pelago.inlineRewrite.reject', '撤回')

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
    if (!model) {
      return
    }
    const maxLine = model.getLineCount()
    const decorations = mountedEditor.createDecorationsCollection(
      pendingHunks.flatMap((hunk, index) => {
        if (hunk.newLines.length === 0) {
          return []
        }
        const startLine = Math.max(1, Math.min(hunk.newStartLine, maxLine))
        const endLine = Math.max(startLine, Math.min(hunk.newEndLine, maxLine))
        const isActive = index === activeHunkIndex
        return [
          {
            range: new monaco.Range(startLine, 1, endLine, model.getLineMaxColumn(endLine)),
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
        if (hunk.originalLines.length === 0) {
          continue
        }
        const domNode = createDeletedZoneNode(
          hunk.originalLines,
          lineHeight,
          fontFamily,
          fontSize,
          contentLeft
        )
        const id = accessor.addZone({
          afterLineNumber: Math.max(0, Math.min(hunk.afterLineNumber, maxLine)),
          heightInLines: hunk.originalLines.length,
          domNode
        })
        zoneIds.push(id)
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
      for (const hunk of pendingHunks) {
        const anchorLine = Math.max(
          1,
          Math.min(hunk.newLines.length > 0 ? hunk.newStartLine : hunk.afterLineNumber + 1, maxLine)
        )
        const lineEndCol = model.getLineMaxColumn(anchorLine)
        const fitsToRight = lineEndCol <= maxVisibleCol
        const anchorCol = Math.max(1, Math.min(lineEndCol, maxVisibleCol))
        const domNode = createHunkActionBarNode({
          acceptLabel,
          rejectLabel,
          offsetLeft: fitsToRight,
          onAccept: () => callbacksRef.current.onAcceptHunk(hunk.id),
          onReject: () => callbacksRef.current.onRejectHunk(hunk.id)
        })
        const preference = fitsToRight
          ? [
              monaco.editor.ContentWidgetPositionPreference.EXACT,
              monaco.editor.ContentWidgetPositionPreference.ABOVE,
              monaco.editor.ContentWidgetPositionPreference.BELOW
            ]
          : [
              monaco.editor.ContentWidgetPositionPreference.ABOVE,
              monaco.editor.ContentWidgetPositionPreference.BELOW
            ]
        const widget: editor.IContentWidget = {
          allowEditorOverflow: true,
          suppressMouseDown: false,
          getId: () => `pelago.inlineRewrite.hunk.${hunk.id}`,
          getDomNode: () => domNode,
          getPosition: () => ({
            position: { lineNumber: anchorLine, column: anchorCol },
            preference
          })
        }
        widgets.push(widget)
        mountedEditor.addContentWidget(widget)
      }
    }

    return () => {
      decorations.clear()
      if (zoneIds.length > 0) {
        mountedEditor.changeViewZones((accessor) => {
          for (const id of zoneIds) {
            accessor.removeZone(id)
          }
        })
      }
      for (const widget of widgets) {
        mountedEditor.removeContentWidget(widget)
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
      className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-border bg-popover/95 px-2 py-1 text-xs text-popover-foreground shadow-floating backdrop-blur-sm"
    >
      <Button type="button" size="xs" variant="default" disabled={streaming} onClick={onAcceptAll}>
        <Check className="size-3" aria-hidden />
        <span>{t('pelago.inlineRewrite.acceptAll', '全部采纳')}</span>
      </Button>
      <Button type="button" size="xs" variant="outline" onClick={onRejectAll}>
        <RotateCcw className="size-3" aria-hidden />
        <span>{t('pelago.inlineRewrite.rejectAll', '全部撤回')}</span>
      </Button>
      <span className="mx-1 h-4 w-px bg-border" aria-hidden />
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={pendingHunks.length <= 1}
        aria-label={t('pelago.inlineRewrite.prevHunk', '上一处')}
        onClick={() => onNavigateHunk('prev')}
      >
        <ArrowUp className="size-3" aria-hidden />
        <span>{t('pelago.inlineRewrite.prevHunk', '上一处')}</span>
      </Button>
      <span className="px-1 font-mono text-2xs text-muted-foreground tabular-nums">
        {t('pelago.inlineRewrite.hunkCounter', '{{current}} / {{total}}', {
          current: displayIndex,
          total: pendingHunks.length
        })}
      </span>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={pendingHunks.length <= 1}
        aria-label={t('pelago.inlineRewrite.nextHunk', '下一处')}
        onClick={() => onNavigateHunk('next')}
      >
        <span>{t('pelago.inlineRewrite.nextHunk', '下一处')}</span>
        <ArrowDown className="size-3" aria-hidden />
      </Button>
    </div>
  )
}
