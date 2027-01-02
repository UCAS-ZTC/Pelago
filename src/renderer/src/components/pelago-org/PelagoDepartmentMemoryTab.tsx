// Scoped per-department MEMORY.md editor tab (~/.pelago/bots/_departments/<deptId>/MEMORY.md) with encrypted drafts & CAS.
import { useEffect, useId, useRef } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { PelagoDraftStatusBanner } from '@/components/pelago-drafts/PelagoDraftStatusBanner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoDepartmentMemoryEditor } from './use-pelago-department-memory-editor'

export function PelagoDepartmentMemoryTab({
  deptId,
  deptName,
  target,
  fillHeight = false,
  onDirtyChange
}: {
  deptId: string
  deptName: string
  target: PelagoOrgRpcTarget
  fillHeight?: boolean
  onDirtyChange?: (dirty: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const textareaId = useId()
  const hostId = getRuntimeTargetHostId(target)
  const containerRef = useRef<HTMLDivElement>(null)
  const editor = usePelagoDepartmentMemoryEditor({
    deptId,
    deptName,
    hostId,
    target,
    offline: false,
    containerRef
  })

  useEffect(() => {
    onDirtyChange?.(editor.deptDraft.dirty)
  }, [editor.deptDraft.dirty, onDirtyChange])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const editorLocked = editor.loading || editor.saving || editor.loadError !== null
  const lineCount =
    editor.deptDraft.text.length === 0 ? 0 : editor.deptDraft.text.split(/\r?\n/).length

  return (
    <div
      ref={containerRef}
      data-pelago-unsaved-dirty={editor.deptDraft.dirty ? 'true' : undefined}
      className={fillHeight ? 'flex min-h-0 flex-1 flex-col gap-3 pt-3' : 'flex flex-col gap-2.5 pt-3'}
    >
      <p className="max-w-[72ch] text-2xs leading-relaxed text-muted-foreground">
        {t(
          'ztc.org.dept.memoryDesc',
          'Scoped shared MEMORY.md injected only into members of {{name}} (saves tokens and prevents cross-department noise).',
          { name: deptName }
        )}
      </p>

      {editor.loaded ? (
        <PelagoDraftStatusBanner
          conflict={editor.deptDraft.conflict}
          draftText={editor.deptDraft.text}
          restored={editor.deptDraft.restored}
          protection={editor.deptDraft.protection}
          dirty={editor.deptDraft.dirty}
          saving={editor.saving}
          onReloadDisk={editor.handleReloadConflict}
          onOverwriteMine={editor.handleOverwriteConflict}
          onDiscardRestored={editor.deptDraft.discard}
        />
      ) : null}

      {editor.loadError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-2xs text-destructive"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="truncate">{editor.loadError}</span>
          </span>
          <Button type="button" size="xs" variant="outline" onClick={editor.handleRetry}>
            <RefreshCw className="size-3" />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}

      <Label htmlFor={textareaId} className="sr-only">
        {t('ztc.org.dept.memoryAria', '{{name}} department memory', { name: deptName })}
      </Label>
      <Textarea
        id={textareaId}
        variant={fillHeight ? 'code' : undefined}
        rows={fillHeight ? undefined : 12}
        disabled={editorLocked}
        value={editor.deptDraft.text}
        onChange={(e) => editor.deptDraft.setText(e.target.value)}
        className={fillHeight ? 'min-h-[clamp(12rem,34dvh,18rem)] flex-1 resize-none' : undefined}
        placeholder={t(
          'ztc.org.dept.memoryPlaceholder',
          'e.g. Brand voice guidelines, platform taboo words, reusable checklists, weekly targets…'
        )}
      />
      <div
        className={
          fillHeight
            ? 'flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3'
            : 'flex justify-end'
        }
      >
        {fillHeight ? (
          <div className="flex items-center gap-2 text-3xs tabular-nums">
            <span className="rounded-md bg-muted/60 px-2 py-0.5 font-mono text-muted-foreground">
              {t('pelago.shared.soul.stats', '{{lines}} lines · {{chars}} chars', {
                lines: lineCount,
                chars: editor.deptDraft.text.length
              })}
            </span>
            <span
              className={
                editor.deptDraft.dirty
                  ? 'rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2 py-0.5 font-medium text-foreground'
                  : 'rounded-md border border-border/70 bg-card px-2 py-0.5 font-medium text-muted-foreground'
              }
            >
              {editor.deptDraft.dirty
                ? t('pelago.shared.soul.unsaved', 'Unsaved')
                : t('pelago.shared.soul.saved', 'Saved')}
            </span>
          </div>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={editorLocked}
          onClick={() => void editor.saveMemory(editor.deptDraft.text, editor.deptDraft.expectedSignature)}
        >
          {editor.saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{t('ztc.org.dept.saveMemory', 'Save Department Memory')}</span>
        </Button>
      </div>
    </div>
  )
}
