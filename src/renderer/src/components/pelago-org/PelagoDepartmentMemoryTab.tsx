// Scoped per-department MEMORY.md editor tab (~/.orca/bots/_departments/<deptId>/MEMORY.md) with live sync & dirty guards.
import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  fetchPelagoDepartmentMemory,
  savePelagoDepartmentMemory,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export function PelagoDepartmentMemoryTab({
  deptId,
  deptName,
  target,
  onDirtyChange
}: {
  deptId: string
  deptName: string
  target: PelagoOrgRpcTarget
  onDirtyChange?: (dirty: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const textareaId = useId()
  const [text, setText] = useState('')
  const [savedText, setSavedText] = useState('')
  const [externalDiskText, setExternalDiskText] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)

  const dirty = !loading && loadError === null && text !== savedText
  const dirtyRef = useRef(false)
  const textRef = useRef('')
  const savedTextRef = useRef('')
  useEffect(() => {
    dirtyRef.current = dirty
    textRef.current = text
    savedTextRef.current = savedText
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange, savedText, text])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(null)
    setExternalDiskText(null)
    void fetchPelagoDepartmentMemory(deptId, target)
      .then((res) => {
        if (active) {
          textRef.current = res.text
          savedTextRef.current = res.text
          dirtyRef.current = false
          setText(res.text)
          setSavedText(res.text)
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : t('ztc.org.dept.memoryLoadFailed', 'Could not load department MEMORY.md.')
          )
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [deptId, reloadNonce, t, target])

  const hostId = getRuntimeTargetHostId(target)
  useEffect(() => {
    let active = true
    const stop = onBotsChanged(
      () => {
        void fetchPelagoDepartmentMemory(deptId, target)
          .then((res) => {
            if (!active) {
              return
            }
            if (!dirtyRef.current) {
              textRef.current = res.text
              savedTextRef.current = res.text
              setText(res.text)
              setSavedText(res.text)
              setExternalDiskText(null)
            } else if (res.text === textRef.current) {
              savedTextRef.current = res.text
              dirtyRef.current = false
              setSavedText(res.text)
              setExternalDiskText(null)
            } else if (res.text !== savedTextRef.current) {
              setExternalDiskText(res.text)
            }
          })
          .catch(() => undefined)
      },
      hostId,
      { kinds: ['org'] }
    )
    return () => {
      active = false
      stop()
    }
  }, [deptId, hostId, target])

  const handleSave = async () => {
    if (loadError !== null) {
      return
    }
    const textToSave = text
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoDepartmentMemory({ deptId, text: textToSave }, target)
          savedTextRef.current = textToSave
          dirtyRef.current = textRef.current !== textToSave
          setSavedText(textToSave)
          setExternalDiskText(null)
          toast.success(t('ztc.org.dept.memorySaved', 'Department MEMORY.md saved.'))
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Save failed.'))
        }
      },
      () => setSaving(false)
    )
  }

  // Block editing/saving while load failed so stale empty state can never overwrite remote MEMORY.md.
  const editorLocked = loading || saving || loadError !== null

  return (
    <div
      data-pelago-unsaved-dirty={dirty ? 'true' : undefined}
      className="flex flex-col gap-2.5 pt-3"
    >
      <p className="text-2xs text-muted-foreground">
        {t(
          'ztc.org.dept.memoryDesc',
          'Scoped shared MEMORY.md injected only into members of {{name}} (saves tokens and prevents cross-department noise).',
          { name: deptName }
        )}
      </p>
      {externalDiskText !== null ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-2xs text-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            <span>
              {t(
                'ztc.org.dept.memoryExternalUpdate',
                'Department MEMORY.md changed externally. Your unsaved edits were preserved.'
              )}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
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
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-2xs text-destructive"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="truncate">{loadError}</span>
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <RefreshCw className="size-3" />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}
      <Label htmlFor={textareaId} className="sr-only">
        {t('ztc.org.dept.memoryAria', '{{name}} MEMORY.md', { name: deptName })}
      </Label>
      <Textarea
        id={textareaId}
        rows={12}
        disabled={editorLocked}
        value={text}
        onChange={(e) => {
          textRef.current = e.target.value
          setText(e.target.value)
        }}
        placeholder={t(
          'ztc.org.dept.memoryPlaceholder',
          'e.g. Brand voice guidelines, platform taboo words, reusable checklists, weekly targets…'
        )}
      />
      <div className="flex justify-end">
        <Button type="button" size="sm" disabled={editorLocked} onClick={() => void handleSave()}>
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{t('ztc.org.dept.saveMemory', 'Save Department Memory')}</span>
        </Button>
      </div>
    </div>
  )
}
