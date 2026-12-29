// War-Room department shared MEMORY.md editor sharing the exact encrypted draft scope with Org Department Memory.
import { useId, useRef } from 'react'
import { AlertCircle, Brain, Loader2, RefreshCw, RotateCcw, Save } from 'lucide-react'
import { PelagoDraftStatusBanner } from '@/components/pelago-drafts/PelagoDraftStatusBanner'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { usePelagoDepartmentMemoryEditor } from '@/components/pelago-org/use-pelago-department-memory-editor'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'

/** Matches `MAX_DEPARTMENT_MEMORY_CHARS` in `pelago-org-preamble.ts` and `ztc-department-turn-sync.ts`. */
export const DEPARTMENT_MEMORY_INJECTION_LIMIT = 4_000

export function DepartmentMemoryEditor({
  dept,
  hostId,
  target,
  offline
}: {
  dept: PelagoDepartmentRecord
  hostId: BotGroup['hostId']
  target: PelagoOrgRpcTarget | null
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const textareaId = useId()
  const containerRef = useRef<HTMLElement>(null)
  const editor = usePelagoDepartmentMemoryEditor({
    deptId: dept.deptId,
    deptName: dept.name,
    hostId,
    target,
    offline,
    containerRef
  })

  const uiLocale = getIntlLocale()
  const charCount = editor.deptDraft.text.length
  const usagePct = Math.min(100, Math.round((charCount / DEPARTMENT_MEMORY_INJECTION_LIMIT) * 100))
  const overBudget = charCount > DEPARTMENT_MEMORY_INJECTION_LIMIT
  const nearBudget = !overBudget && charCount >= Math.round(DEPARTMENT_MEMORY_INJECTION_LIMIT * 0.85)
  const initialFetching = !offline && target !== null && !editor.hasLoaded && editor.loadError === null
  const editorLocked =
    offline || !target || initialFetching || editor.loading || editor.saving || editor.loadError !== null

  return (
    <section
      ref={containerRef}
      data-pelago-warroom-dept-memory-section=""
      data-pelago-unsaved-dirty={editor.deptDraft.dirty ? 'true' : undefined}
      className="space-y-2"
    >
      <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Brain className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.warroom.deptMemoryTitle', 'Department Memory')}
          </span>
        </span>
        <Badge variant="outline" className="max-w-[55%] shrink-0">
          <span className="truncate">{dept.name}</span>
        </Badge>
      </div>

      <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.warroom.deptMemoryDesc',
            'Automatically injected into members of {{name}} on their next turn.',
            { name: dept.name }
          )}
        </p>

        {offline ? (
          <p className="rounded-md bg-muted/45 px-2.5 py-2 text-2xs text-muted-foreground">
            {t(
              'pelago.warroom.memoryOffline',
              'Host is offline. Reconnect to view or edit department memory.'
            )}
          </p>
        ) : (
          <>
            {editor.loaded ? (
              <PelagoDraftStatusBanner
                compact
                conflict={editor.deptDraft.conflict}
                draftText={editor.deptDraft.text}
                restored={editor.deptDraft.restored}
                protection={editor.deptDraft.protection}
                dirty={editor.deptDraft.dirty}
                saving={editor.saving}
                offline={offline}
                onReloadDisk={editor.handleReloadConflict}
                onOverwriteMine={editor.handleOverwriteConflict}
                onDiscardRestored={editor.deptDraft.discard}
              />
            ) : null}

            {editor.loadError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-2xs text-destructive"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{editor.loadError}</span>
                </span>
                <Button type="button" size="xs" variant="outline" onClick={editor.handleRetry}>
                  <RefreshCw className="size-3" aria-hidden />
                  <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
                </Button>
              </div>
            ) : null}

            <Label htmlFor={textareaId} className="sr-only">
              {t('ztc.org.dept.memoryAria', '{{name}} department memory', { name: dept.name })}
            </Label>
            <Textarea
              id={textareaId}
              data-pelago-warroom-dept-memory=""
              variant="code"
              rows={9}
              disabled={editorLocked}
              value={editor.deptDraft.text}
              onChange={(event) => editor.deptDraft.setText(event.target.value)}
              className="min-h-[10rem] resize-y"
              placeholder={
                initialFetching || editor.loading
                  ? t('pelago.warroom.deptMemoryLoading', 'Loading department memory…')
                  : t(
                      'ztc.org.dept.memoryPlaceholder',
                      'e.g. Brand voice guidelines, platform taboo words, reusable checklists, weekly targets…'
                    )
              }
            />

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-3xs tabular-nums">
                <span className="text-muted-foreground">
                  {t('pelago.warroom.memoryBudgetLabel', 'Injection budget')}
                </span>
                <span
                  className={cn(
                    'font-mono',
                    overBudget
                      ? 'font-medium text-destructive'
                      : nearBudget
                        ? 'font-medium text-[var(--status-warning-foreground,var(--foreground))]'
                        : 'text-muted-foreground'
                  )}
                >
                  {charCount.toLocaleString(uiLocale)} / {DEPARTMENT_MEMORY_INJECTION_LIMIT.toLocaleString(uiLocale)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={t('pelago.warroom.memoryBudgetLabel', 'Injection budget')}
                aria-valuemin={0}
                aria-valuemax={DEPARTMENT_MEMORY_INJECTION_LIMIT}
                aria-valuenow={Math.min(charCount, DEPARTMENT_MEMORY_INJECTION_LIMIT)}
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    overBudget
                      ? 'bg-destructive'
                      : nearBudget
                        ? 'bg-[var(--status-warning-border)]'
                        : 'bg-primary'
                  )}
                  style={{ width: `${usagePct}%` }}
                />
              </div>
              {overBudget ? (
                <p className="text-3xs text-destructive">
                  {t(
                    'pelago.warroom.memoryOverBudget',
                    'Exceeds the {{limit}}-character auto-injection cap; trailing content will be truncated in context.',
                    { limit: DEPARTMENT_MEMORY_INJECTION_LIMIT.toLocaleString(uiLocale) }
                  )}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span
                className={cn(
                  'rounded-md border px-2 py-0.5 text-3xs font-medium',
                  editor.deptDraft.dirty
                    ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-background)] text-foreground'
                    : 'border-border/70 bg-card text-muted-foreground'
                )}
              >
                {initialFetching || editor.loading
                  ? t('pelago.warroom.loadingShort', 'Loading…')
                  : editor.deptDraft.dirty
                    ? t('pelago.shared.soul.unsaved', 'Unsaved')
                    : t('pelago.shared.soul.saved', 'Saved')}
              </span>
              <div className="flex items-center gap-1.5">
                {editor.deptDraft.dirty ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={editor.saving}
                    onClick={editor.deptDraft.discard}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    <span>{t('pelago.warroom.resetShort', 'Reset')}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  data-pelago-warroom-memory-save=""
                  disabled={editorLocked || !editor.deptDraft.dirty}
                  onClick={() =>
                    void editor.saveMemory(editor.deptDraft.text, editor.deptDraft.expectedSignature)
                  }
                >
                  {editor.saving ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden />
                  ) : (
                    <Save className="size-3" aria-hidden />
                  )}
                  <span>{t('pelago.warroom.saveMemoryShort', 'Save memory')}</span>
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
