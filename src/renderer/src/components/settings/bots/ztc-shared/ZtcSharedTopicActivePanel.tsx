// Active shared topic markdown editor panel with unified encrypted draft conflict/restored banner.
import { Loader2, Save, Trash2, X } from 'lucide-react'
import { PelagoDraftStatusBanner } from '@/components/pelago-drafts/PelagoDraftStatusBanner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { DraftProtectionMode } from '@/lib/drafts/encrypted-scoped-drafts'
import type { DraftConflictState } from '@/lib/drafts/use-encrypted-draft'

export function ZtcSharedTopicActivePanel({
  activeTopic,
  text,
  dirty,
  loading,
  saving,
  offline,
  confirmDelete,
  conflict,
  restored,
  protection,
  onChange,
  onSave,
  onReloadDisk,
  onOverwriteMine,
  onDiscardRestored,
  onRequestDelete,
  onConfirmDelete,
  onClose
}: {
  activeTopic: string
  text: string
  dirty: boolean
  loading: boolean
  saving: boolean
  offline: boolean
  confirmDelete: boolean
  conflict: DraftConflictState | null
  restored: { savedAt: number } | null
  protection: DraftProtectionMode
  onChange: (next: string) => void
  onSave: () => void
  onReloadDisk: () => void
  onOverwriteMine: () => void
  onDiscardRestored: () => void
  onRequestDelete: () => void
  onConfirmDelete: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className="min-w-0 max-w-full truncate font-mono text-2xs font-medium text-foreground"
          title={`memory/${activeTopic}`}
        >
          memory/{activeTopic}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            disabled={offline || saving || loading || !dirty}
            onClick={onSave}
          >
            {saving ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
            {t('ztc.shared.memory.saveTopic', 'Save topic')}
          </Button>
          {confirmDelete ? (
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={offline || saving || loading}
              onClick={onConfirmDelete}
            >
              <Trash2 className="size-3" />
              {t('ztc.shared.memory.confirmDeleteTopic', 'Confirm delete')}
            </Button>
          ) : (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={offline || saving || loading}
              aria-label={t('ztc.shared.memory.deleteTopicAria', 'Delete topic')}
              onClick={onRequestDelete}
            >
              <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
            </Button>
          )}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={saving}
            aria-label={t('ztc.shared.memory.closeTopicAria', 'Close topic editor')}
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {!loading ? (
        <PelagoDraftStatusBanner
          compact
          conflict={conflict}
          draftText={text}
          restored={restored}
          protection={protection}
          dirty={dirty}
          saving={saving}
          offline={offline}
          onReloadDisk={onReloadDisk}
          onOverwriteMine={onOverwriteMine}
          onDiscardRestored={onDiscardRestored}
        />
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t('ztc.shared.memory.loadingTopic', 'Loading topic…')}
        </div>
      ) : (
        <Textarea
          variant="code"
          rows={6}
          disabled={offline || saving}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          aria-label={`memory/${activeTopic}`}
        />
      )}
    </div>
  )
}
