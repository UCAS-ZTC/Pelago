// Department shared MEMORY.md editor with request-sequence race guard and external-change conflict recovery.
import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, Brain, Loader2, RefreshCw, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import { fetchPelagoDepartmentMemory, savePelagoDepartmentMemory, type PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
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
  const [text, setText] = useState('')
  const [savedText, setSavedText] = useState('')
  const [externalDiskText, setExternalDiskText] = useState<string | null>(null)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(() => !offline && target !== null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)

  const dirty = hasLoaded && !loading && loadError === null && text !== savedText
  const dirtyRef = useRef(false)
  const textRef = useRef('')
  const savedTextRef = useRef('')
  const hasLoadedRef = useRef(false)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    dirtyRef.current = dirty
    textRef.current = text
    savedTextRef.current = savedText
    hasLoadedRef.current = hasLoaded
  }, [dirty, hasLoaded, savedText, text])

  useEffect(() => {
    if (offline || !target) { return }
    let active = true
    const seq = ++requestSeqRef.current
    void fetchPelagoDepartmentMemory(dept.deptId, target)
      .then((res) => {
        if (!active || seq !== requestSeqRef.current) { return }
        if (hasLoadedRef.current && dirtyRef.current) {
          if (res.text === textRef.current) {
            savedTextRef.current = res.text; dirtyRef.current = false
            setSavedText(res.text); setExternalDiskText(null)
          } else if (res.text !== savedTextRef.current) {
            setExternalDiskText(res.text)
          }
        } else {
          textRef.current = res.text; savedTextRef.current = res.text; dirtyRef.current = false
          setText(res.text); setSavedText(res.text); setExternalDiskText(null)
        }
        hasLoadedRef.current = true; setHasLoaded(true); setLoadError(null)
      })
      .catch((err: unknown) => {
        if (!active || seq !== requestSeqRef.current) { return }
        setLoadError(err instanceof Error ? err.message : translate('ztc.org.dept.memoryLoadFailed', 'Could not load department MEMORY.md.'))
      })
      .finally(() => { if (active && seq === requestSeqRef.current) { setLoading(false) } })
    return () => { active = false }
  }, [dept.deptId, offline, reloadNonce, target])

  useEffect(() => {
    if (offline || !target) { return }
    let active = true
    const stop = onBotsChanged(
      () => {
        const seq = ++requestSeqRef.current
        void fetchPelagoDepartmentMemory(dept.deptId, target)
          .then((res) => {
            if (!active || seq !== requestSeqRef.current) { return }
            hasLoadedRef.current = true; setHasLoaded(true); setLoadError(null)
            if (!dirtyRef.current) {
              textRef.current = res.text; savedTextRef.current = res.text
              setText(res.text); setSavedText(res.text); setExternalDiskText(null)
            } else if (res.text === textRef.current) {
              savedTextRef.current = res.text; dirtyRef.current = false
              setSavedText(res.text); setExternalDiskText(null)
            } else if (res.text !== savedTextRef.current) {
              setExternalDiskText(res.text)
            }
          })
          .catch(() => undefined)
      },
      hostId,
      { kinds: ['org'] }
    )
    return () => { active = false; stop() }
  }, [dept.deptId, hostId, offline, target])

  const handleSave = async () => {
    if (offline || !target || !hasLoaded || loadError !== null || saving) {
      return
    }
    const textToSave = text
    // Advance request sequence before and after save so stale pre-save refreshes cannot overwrite freshly saved content.
    requestSeqRef.current += 1
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const res = await savePelagoDepartmentMemory(
            { deptId: dept.deptId, text: textToSave },
            target
          )
          requestSeqRef.current += 1
          const persisted = typeof res.text === 'string' ? res.text : textToSave
          savedTextRef.current = persisted
          dirtyRef.current = textRef.current !== persisted
          setSavedText(persisted)
          if (textRef.current === textToSave) {
            textRef.current = persisted
            setText(persisted)
          }
          setExternalDiskText(null)
          toast.success(t('ztc.org.dept.memorySaved', 'Department MEMORY.md saved.'))
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Save failed.'))
        }
      },
      () => setSaving(false)
    )
  }

  const handleRetry = () => {
    setLoading(true)
    setLoadError(null)
    setExternalDiskText(null)
    setReloadNonce((n) => n + 1)
  }

  const uiLocale = getIntlLocale()
  const charCount = text.length
  const usagePct = Math.min(100, Math.round((charCount / DEPARTMENT_MEMORY_INJECTION_LIMIT) * 100))
  const overBudget = charCount > DEPARTMENT_MEMORY_INJECTION_LIMIT
  const nearBudget = !overBudget && charCount >= Math.round(DEPARTMENT_MEMORY_INJECTION_LIMIT * 0.85)
  const initialFetching = !offline && target !== null && !hasLoaded && loadError === null
  const editorLocked = offline || !target || initialFetching || loading || saving || loadError !== null

  return (
    <section
      data-pelago-warroom-dept-memory-section=""
      data-pelago-unsaved-dirty={dirty ? 'true' : undefined}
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
            {externalDiskText !== null ? (
              <div
                role="alert"
                className="space-y-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] p-2 text-2xs text-foreground"
              >
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>
                    {t(
                      'ztc.org.dept.memoryExternalUpdate',
                      'Department MEMORY.md changed externally. Your unsaved edits were preserved.'
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={saving}
                    onClick={() => {
                      textRef.current = externalDiskText
                      savedTextRef.current = externalDiskText
                      dirtyRef.current = false
                      setText(externalDiskText)
                      setSavedText(externalDiskText)
                      setExternalDiskText(null)
                    }}
                  >
                    <RefreshCw className="size-3" aria-hidden />
                    <span>{t('ztc.shared.soulConflictReload', 'Reload disk version')}</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setExternalDiskText(null)}
                  >
                    <span>{t('pelago.common.keepEditing', 'Keep editing')}</span>
                  </Button>
                </div>
              </div>
            ) : null}

            {loadError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-2xs text-destructive"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{loadError}</span>
                </span>
                <Button type="button" size="xs" variant="outline" onClick={handleRetry}>
                  <RefreshCw className="size-3" aria-hidden />
                  <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
                </Button>
              </div>
            ) : null}

            <Label htmlFor={textareaId} className="sr-only">
              {t('ztc.org.dept.memoryAria', '{{name}} MEMORY.md', { name: dept.name })}
            </Label>
            <Textarea
              id={textareaId}
              data-pelago-warroom-dept-memory=""
              variant="code"
              rows={9}
              disabled={editorLocked}
              value={text}
              onChange={(event) => {
                textRef.current = event.target.value
                setText(event.target.value)
              }}
              className="min-h-[10rem] resize-y"
              placeholder={
                initialFetching || loading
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
                  dirty
                    ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-background)] text-foreground'
                    : 'border-border/70 bg-card text-muted-foreground'
                )}
              >
                {initialFetching || loading
                  ? t('pelago.warroom.loadingShort', 'Loading…')
                  : dirty
                    ? t('pelago.shared.soul.unsaved', 'Unsaved')
                    : t('pelago.shared.soul.saved', 'Saved')}
              </span>
              <div className="flex items-center gap-1.5">
                {dirty ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      textRef.current = savedText
                      dirtyRef.current = false
                      setText(savedText)
                    }}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    <span>{t('pelago.warroom.resetShort', 'Reset')}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  data-pelago-warroom-memory-save=""
                  disabled={editorLocked || !dirty}
                  onClick={() => void handleSave()}
                >
                  {saving ? (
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
