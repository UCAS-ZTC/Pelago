// In-editor read-only Office document viewer (.docx / .xlsx / .pptx) replacing "Binary file — cannot display".
import { useEffect, useState } from 'react'
import { FileSpreadsheet, FileText, Presentation } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { basename } from '@/lib/path'
import type { RuntimeFileReadArgs } from '@/runtime/files/runtime-file-client-types'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import type { PendingEditorReveal } from '@/store/slices/editor/types/pending-editor-reveal'
import { BinaryFileDefaultAppButton } from '../editor/document-media/BinaryFileDefaultAppButton'
import { ExternalFileChangeBanner } from '../editor/external-changes/ExternalFileChangeBanner'
import type { ReloadContentOptions } from '../editor/loading/editor-panel-content-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { detectOfficePreviewKind } from './pelago-office-preview-model'
import { PelagoOfficeSnapshotView } from './PelagoOfficeSnapshotView'

type OfficePreviewRpcResult = {
  label: string
  mediaType: string | null
  text: string
  pageCount: number | null
}

export function PelagoEditorOfficeViewer({
  file,
  byteSource,
  reveal,
  reloadContent
}: {
  file: OpenFile
  byteSource?: RuntimeFileReadArgs
  reveal?: PendingEditorReveal | null
  reloadContent?: (file: OpenFile, options?: ReloadContentOptions) => void
}): React.JSX.Element {
  const { filePath, worktreeId, runtimeEnvironmentId } = file
  const t = useTranslate()
  const [reloadNonce, setReloadNonce] = useState(0)
  const [latchedReveal, setLatchedReveal] = useState<{
    filePath: string
    reveal: PendingEditorReveal
  } | null>(null)
  const [state, setState] = useState<{
    key: string
    data: OfficePreviewRpcResult | null
    error: string | null
  } | null>(null)
  const effectiveTarget =
    byteSource?.target ??
    (runtimeEnvironmentId
      ? ({ kind: 'environment', environmentId: runtimeEnvironmentId } as const)
      : ({ kind: 'local' } as const))
  const effectiveConnectionId = byteSource?.connectionId
  const targetKey =
    effectiveTarget.kind === 'environment' ? effectiveTarget.environmentId : 'local'
  const requestKey = `${targetKey}:${effectiveConnectionId ?? ''}:${worktreeId}:${filePath}:${reloadNonce}`

  useEffect(() => {
    let cancelled = false
    const rpcTarget =
      byteSource?.target ??
      (runtimeEnvironmentId
        ? ({ kind: 'environment', environmentId: runtimeEnvironmentId } as const)
        : ({ kind: 'local' } as const))
    void callRuntimeRpc<OfficePreviewRpcResult>(rpcTarget, 'pelago.artifacts.previewOffice', {
      filePath,
      worktreeId,
      ...(effectiveConnectionId ? { connectionId: effectiveConnectionId } : {})
    })
      .then((data) => {
        if (!cancelled) {
          setState({ key: requestKey, data, error: null })
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            key: requestKey,
            data: null,
            error: err instanceof Error ? err.message : String(err)
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [byteSource?.target, effectiveConnectionId, filePath, requestKey, runtimeEnvironmentId, worktreeId])

  const current = state?.key === requestKey ? state : null
  const activeReveal =
    reveal ?? (latchedReveal?.filePath === filePath ? latchedReveal.reveal : null)

  useEffect(() => {
    if (!current?.data || !reveal) {
      return
    }
    const timer = window.setTimeout(() => {
      setLatchedReveal({ filePath, reveal })
      if (useAppStore.getState().pendingEditorReveal === reveal) {
        useAppStore.getState().setPendingEditorReveal(null)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [current?.data, filePath, reveal])

  const kind = detectOfficePreviewKind(current?.data?.mediaType, filePath) ?? 'docx'
  const fileName = basename(filePath)
  const Icon = kind === 'xlsx' ? FileSpreadsheet : kind === 'pptx' ? Presentation : FileText
  const kindBadge = kind === 'xlsx' ? 'XLSX' : kind === 'pptx' ? 'PPTX' : 'DOCX'

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {file?.externalMutation === 'changed' && reloadContent ? (
        <ExternalFileChangeBanner
          file={file}
          currentContent=""
          reloadContent={(targetFile) => {
            reloadContent(targetFile)
            setReloadNonce((n) => n + 1)
          }}
          binary
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="truncate font-mono text-xs font-medium text-foreground" title={filePath}>
            {fileName}
          </span>
          <Badge variant="outline">{kindBadge}</Badge>
          <Badge variant="secondary">
            {t('pelago.evidence.officeReadOnly', 'Read-only preview')}
          </Badge>
          {activeReveal?.rowNumber != null && activeReveal.columnName ? (
            <Badge variant="outline">
              <span className="font-mono tabular-nums">{`R${activeReveal.rowNumber} · ${activeReveal.columnName}`}</span>
            </Badge>
          ) : activeReveal?.pageNumber != null ? (
            <Badge variant="outline">
              <span className="font-mono tabular-nums">
                {t('pelago.evidence.slideNumber', 'Slide {{n}}', { n: activeReveal.pageNumber })}
              </span>
            </Badge>
          ) : null}
        </div>
        {byteSource ? <BinaryFileDefaultAppButton source={byteSource} /> : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-4">
        {current === null ? (
          <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
            {t('pelago.evidence.loadingOfficePreview', 'Extracting Office document preview…')}
          </div>
        ) : current.error || !current.data ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
            <p className="max-w-md break-words">
              {current.error ??
                t(
                  'pelago.evidence.officePreviewUnavailable',
                  'Could not render an in-app preview for this Office document.'
                )}
            </p>
            {byteSource ? <BinaryFileDefaultAppButton source={byteSource} /> : null}
          </div>
        ) : (
          <PelagoOfficeSnapshotView
            kind={kind}
            text={current.data.text}
            label={current.data.label || fileName}
            maxHeightClass="flex-1 min-h-0"
            reveal={
              activeReveal
                ? {
                    lineNumber: activeReveal.line,
                    colStart: activeReveal.column,
                    pageNumber: activeReveal.pageNumber,
                    rowNumber: activeReveal.rowNumber,
                    columnName: activeReveal.columnName,
                    matchedText: activeReveal.matchedText
                  }
                : null
            }
          />
        )}
      </div>
    </div>
  )
}
