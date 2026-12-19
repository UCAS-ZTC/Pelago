// Editorial Company SOUL.md editor block shared by frameless and classic Shared Bot Hub layouts.
import { AlertTriangle, Loader2, RefreshCw, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import type { SoulConflictState } from './use-ztc-shared-hub-state'

function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

export function ZtcSharedSoulEditor({
  folder,
  soulDraft,
  savedSoul,
  saving,
  offline = false,
  frameless,
  conflict = null,
  onChange,
  onSave,
  onDiscard,
  onOverwriteConflict,
  onReloadConflict
}: {
  folder: string
  soulDraft: string
  savedSoul: string
  saving: boolean
  offline?: boolean
  frameless: boolean
  conflict?: SoulConflictState | null
  onChange: (next: string) => void
  onSave: () => void
  onDiscard?: () => void
  onOverwriteConflict?: () => void
  onReloadConflict?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const dirty = soulDraft !== savedSoul || Boolean(conflict && soulDraft !== conflict.diskSoul)

  const handleDiscard = async (): Promise<void> => {
    const ok = await confirmDiscard({
      title: t('ztc.shared.discardSoulTitle', 'Discard unsaved SOUL.md edits?'),
      description: t(
        'ztc.shared.discardSoulDesc',
        'Your unsaved changes to shared instructions will be lost.'
      )
    })
    if (!ok) {
      return
    }
    if (onDiscard) {
      onDiscard()
    } else {
      onChange(conflict ? conflict.diskSoul : savedSoul)
    }
  }

  return (
    <div
      data-pelago-unsaved-dirty={dirty ? 'true' : undefined}
      className={cn(
        'space-y-3',
        frameless && 'rounded-xl border border-border bg-card p-4 shadow-xs'
      )}
    >
      {frameless ? (
        <div className="space-y-0.5">
          <h2 className="text-xs font-semibold text-foreground">
            {t('ztc.shared.tabInstructions', 'Shared Instructions')}
          </h2>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.shared.soulDesc',
              'Company-wide SOUL.md guidelines automatically inherited on every employee’s next turn.'
            )}
          </p>
        </div>
      ) : null}
      {conflict ? (
        <div
          role="alert"
          data-pelago-soul-conflict=""
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs"
        >
          <div className="flex items-start gap-2 text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-semibold">
                {t(
                  'ztc.shared.soulConflictTitle',
                  'SOUL.md changed on disk — your draft was preserved'
                )}
              </p>
              <p className="text-2xs text-foreground/85">
                {t(
                  'ztc.shared.soulConflictDetail',
                  'Another session or employee updated SOUL.md since you opened it. Choose whether to overwrite disk with your draft or reload the latest disk version.'
                )}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={saving || offline}
              onClick={onReloadConflict}
            >
              <RefreshCw className="size-3" aria-hidden />
              {t('ztc.shared.soulConflictReload', 'Reload disk version')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={saving || offline}
              onClick={onOverwriteConflict}
            >
              {saving ? (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Save className="size-3" aria-hidden />
              )}
              {t('ztc.shared.soulConflictOverwrite', 'Overwrite with my draft')}
            </Button>
          </div>
        </div>
      ) : null}
      <Textarea
        variant="code"
        value={soulDraft}
        disabled={offline}
        onChange={(event) => onChange(event.target.value)}
        className={frameless ? 'min-h-[clamp(18rem,56dvh,46rem)]' : 'min-h-[12rem]'}
        aria-label={t('ztc.shared.instructionsAria', 'Shared global bot instructions')}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 max-w-full truncate font-mono text-2xs text-muted-foreground">
          {joinDisplayPath(folder, 'SOUL.md')}
        </span>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={saving || offline}
              onClick={() => void handleDiscard()}
            >
              {t('ztc.shared.discard', 'Discard')}
            </Button>
          ) : null}
          <Button type="button" size="xs" disabled={!dirty || saving || offline} onClick={onSave}>
            {saving ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Save className="size-3.5" aria-hidden />
            )}
            {saving
              ? t('ztc.shared.saving', 'Saving…')
              : t('ztc.shared.saveInstructions', 'Save instructions')}
          </Button>
        </div>
      </div>
    </div>
  )
}
