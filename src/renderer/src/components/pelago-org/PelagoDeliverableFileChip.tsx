// One file of a result: opens it on this computer after the safety checks, or copies its path.
import { Copy, ExternalLink, FileText, FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { type Translate, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { handleOsFileDragStart, isLocalDraggableFilePath } from '@/lib/files/drag-out-os-file'
import {
  basenameOfFilePath,
  isSafeDirectOpenDeliverable,
  openLocalDeliverableOrReveal
} from '@/lib/safe-deliverable-file-open'
import { isServerPersistedFullReportPath } from './pelago-delegation-deliverables-parser'

async function copyDeliverablePath(filePath: string, t: Translate): Promise<void> {
  try {
    await window.api.ui.writeClipboardText(filePath)
    toast.success(t('pelago.org.delegation.copiedDeliverablePath', 'Copied deliverable file path.'))
  } catch {
    toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
  }
}

async function openOrCopyDeliverable(
  filePath: string,
  canOpenLocalFile: boolean,
  t: Translate
): Promise<void> {
  if (!canOpenLocalFile) {
    await copyDeliverablePath(filePath, t)
    return
  }
  if (await openLocalDeliverableOrReveal(filePath)) {
    return
  }
  try {
    await window.api.ui.writeClipboardText(filePath)
    toast.info(
      t(
        'pelago.org.delegation.openDeliverableFallbackCopied',
        'Could not open file directly; copied its path instead.'
      )
    )
  } catch {
    toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
  }
}

export function PelagoDeliverableFileChip({
  filePath,
  canOpenLocalFile,
  variant = 'default'
}: {
  filePath: string
  canOpenLocalFile: boolean
  /** `row` is as tall as the buttons beside it and leaves the copy button to the full list. */
  variant?: 'default' | 'row'
}): React.JSX.Element {
  const t = useTranslate()
  const inRow = variant === 'row'
  const draggable = canOpenLocalFile && isLocalDraggableFilePath(filePath)
  const copyTitle = t('pelago.org.delegation.copyDeliverablePathTitle', 'Copy path: {{path}}', {
    path: filePath
  })
  // Office files are shown in their folder, so the button must not promise to open them.
  const opens = isSafeDirectOpenDeliverable(filePath)
  const Hint = canOpenLocalFile ? (opens ? ExternalLink : FolderOpen) : Copy
  return (
    <div className="inline-flex max-w-full min-w-0 items-center overflow-hidden rounded-md border border-border/80 bg-background/80">
      <button
        type="button"
        data-pelago-delegation-file={filePath}
        draggable={draggable ? true : undefined}
        onDragStart={
          draggable
            ? (event) => {
                handleOsFileDragStart(event, filePath)
              }
            : undefined
        }
        onClick={() => void openOrCopyDeliverable(filePath, canOpenLocalFile, t)}
        className={cn(
          'inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-foreground/90 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          inRow ? 'h-5.5 px-2 text-2xs' : 'px-1.5 py-0.5 text-3xs'
        )}
        title={
          canOpenLocalFile
            ? opens
              ? t('pelago.org.delegation.openDeliverableFileTitle', 'Open file: {{path}}', {
                  path: filePath
                })
              : t('pelago.org.delegation.showDeliverableFileTitle', 'Show in folder: {{path}}', {
                  path: filePath
                })
            : copyTitle
        }
      >
        <FileText className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className={cn('truncate', inRow && 'max-w-48')}>
          {isServerPersistedFullReportPath(filePath)
            ? t('pelago.org.delegation.fullReportFile', 'Full Report')
            : basenameOfFilePath(filePath)}
        </span>
        <Hint className="size-2.5 shrink-0 text-muted-foreground/80" aria-hidden />
      </button>
      {canOpenLocalFile && !inRow ? (
        <button
          type="button"
          data-pelago-delegation-file-copy={filePath}
          onClick={() => void copyDeliverablePath(filePath, t)}
          aria-label={copyTitle}
          title={copyTitle}
          className="inline-flex shrink-0 items-center border-l border-border/70 px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Copy className="size-2.5 shrink-0" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
