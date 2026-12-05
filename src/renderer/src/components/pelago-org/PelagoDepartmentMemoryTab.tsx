// Scoped per-department MEMORY.md editor tab (~/.orca/bots/_departments/<deptId>/MEMORY.md).
import { useEffect, useId, useState } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  fetchPelagoDepartmentMemory,
  savePelagoDepartmentMemory,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export function PelagoDepartmentMemoryTab({
  deptId,
  deptName,
  target
}: {
  deptId: string
  deptName: string
  target: PelagoOrgRpcTarget
}): React.JSX.Element {
  const t = useTranslate()
  const textareaId = useId()
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(null)
    void fetchPelagoDepartmentMemory(deptId, target)
      .then((res) => {
        if (active) {
          setText(res.text)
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

  const handleSave = async () => {
    if (loadError !== null) {
      return
    }
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoDepartmentMemory({ deptId, text }, target)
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
    <div className="flex flex-col gap-2.5 pt-3">
      <p className="text-2xs text-muted-foreground">
        {t(
          'ztc.org.dept.memoryDesc',
          'Scoped shared MEMORY.md injected only into members of {{name}} (saves tokens and prevents cross-department noise).',
          { name: deptName }
        )}
      </p>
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
        onChange={(e) => setText(e.target.value)}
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
