// Editorial Company SOUL.md editor block shared by frameless and classic Shared Bot Hub layouts.
import { Loader2, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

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
  onChange,
  onSave
}: {
  folder: string
  soulDraft: string
  savedSoul: string
  saving: boolean
  offline?: boolean
  frameless: boolean
  onChange: (next: string) => void
  onSave: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const dirty = soulDraft !== savedSoul
  return (
    <div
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
      <Textarea
        variant="code"
        value={soulDraft}
        disabled={offline}
        onChange={(event) => onChange(event.target.value)}
        rows={frameless ? 14 : 8}
        aria-label={t('ztc.shared.instructionsAria', 'Shared global bot instructions')}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 max-w-full truncate font-mono text-2xs text-muted-foreground">
          {joinDisplayPath(folder, 'SOUL.md')}
        </span>
        <div className="flex items-center gap-2">
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={saving || offline}
              onClick={() => onChange(savedSoul)}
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
