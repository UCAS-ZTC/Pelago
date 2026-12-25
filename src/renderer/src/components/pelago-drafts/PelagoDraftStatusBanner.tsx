// Unified Nebula Aura draft status banner (conflict + inline diff, restored draft notice, session-only protection notice).
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  History,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { DraftProtectionMode } from '@/lib/drafts/encrypted-scoped-drafts'
import type { DraftConflictState } from '@/lib/drafts/use-encrypted-draft'
import { computeDraftLineDiff } from './draft-line-diff'

export type PelagoDraftStatusBannerProps = {
  conflict?: DraftConflictState | null
  draftText?: string
  restored?: { savedAt: number } | null
  protection?: DraftProtectionMode
  dirty?: boolean
  saving?: boolean
  offline?: boolean
  compact?: boolean
  legacySoulConflictAttr?: boolean
  conflictTitle?: string
  conflictDetail?: string
  reloadLabel?: string
  overwriteLabel?: string
  hideDiff?: boolean
  onReloadDisk?: () => void
  onOverwriteMine?: () => void
  onDiscardRestored?: () => void
}

function formatSavedClock(savedAt: number, locale: string): string {
  try {
    return new Date(savedAt).toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  } catch {
    const d = new Date(savedAt)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
}

export function PelagoDraftStatusBanner({
  conflict = null,
  draftText = '',
  restored = null,
  protection = 'os',
  dirty = false,
  saving = false,
  offline = false,
  compact = false,
  legacySoulConflictAttr = false,
  conflictTitle,
  conflictDetail,
  reloadLabel,
  overwriteLabel,
  hideDiff = false,
  onReloadDisk,
  onOverwriteMine,
  onDiscardRestored
}: PelagoDraftStatusBannerProps): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [showDiff, setShowDiff] = useState(false)

  const diff = useMemo(
    () => (conflict && showDiff && !hideDiff ? computeDraftLineDiff(conflict.diskText, draftText) : null),
    [conflict, draftText, hideDiff, showDiff]
  )

  const showSessionOnly = protection === 'session-only' && (dirty || Boolean(conflict))
  if (!conflict && !restored && !showSessionOnly) {
    return null
  }

  return (
    <div className="flex flex-col gap-1.5">
      {conflict ? (
        <div
          role="alert"
          data-pelago-draft-conflict="true"
          data-pelago-soul-conflict={legacySoulConflictAttr ? '' : undefined}
          className={cn(
            'flex flex-col gap-2 rounded-lg border border-status-warning-border bg-status-warning-background text-foreground',
            compact ? 'px-2.5 py-2 text-2xs' : 'px-3 py-2.5 text-xs'
          )}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-status-warning-text"
              aria-hidden
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-semibold text-foreground">
                {conflictTitle ??
                  t(
                    'pelago.drafts.conflictTitle',
                    'Content changed on disk — your draft was preserved'
                  )}
              </p>
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {conflictDetail ??
                  t(
                    'pelago.drafts.conflictDetail',
                    'Another session or employee updated this content while you were editing. Compare differences, reload the latest disk version, or overwrite with your draft.'
                  )}
              </p>
            </div>
          </div>

          {diff ? (
            <div className="space-y-1.5 rounded-md border border-border/75 bg-background/90 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-3xs text-muted-foreground">
                <span>
                  {t('pelago.drafts.diffLegend', '− Disk latest  /  + My draft')}
                </span>
                <span className="font-mono tabular-nums">
                  <span className="text-destructive">-{diff.removedCount}</span>
                  {' / '}
                  <span className="text-status-success">+{diff.addedCount}</span>
                </span>
              </div>
              <div className="scrollbar-sleek max-h-44 overflow-y-auto rounded border border-border/60 bg-card/80 font-mono text-3xs leading-relaxed">
                {diff.lines.map((row) => (
                  <div
                    key={`${row.kind}:${row.diskLine ?? 'x'}:${row.draftLine ?? 'x'}`}
                    className={cn(
                      'flex gap-2 px-2 py-0.5 whitespace-pre-wrap break-words',
                      row.kind === 'removed' && 'bg-destructive/10 text-destructive',
                      row.kind === 'added' && 'bg-status-success-background text-status-success',
                      row.kind === 'context' && 'text-muted-foreground'
                    )}
                  >
                    <span className="w-3 shrink-0 select-none opacity-75">
                      {row.kind === 'removed' ? '-' : row.kind === 'added' ? '+' : ' '}
                    </span>
                    <span className="min-w-0 flex-1">{row.text || ' '}</span>
                  </div>
                ))}
                {diff.truncated ? (
                  <p className="px-2 py-1 text-3xs text-muted-foreground">
                    {t('pelago.drafts.diffTruncated', 'Showing first 160 diff lines…')}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            {!hideDiff ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setShowDiff((prev) => !prev)}
              >
                {showDiff ? (
                  <ChevronDown className="size-3" aria-hidden />
                ) : (
                  <ChevronRight className="size-3" aria-hidden />
                )}
                {showDiff
                  ? t('pelago.drafts.hideDiff', 'Hide diff')
                  : t('pelago.drafts.showDiff', 'Compare diff')}
              </Button>
            ) : (
              <span />
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {onReloadDisk ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={saving || offline}
                  onClick={onReloadDisk}
                >
                  <RefreshCw className="size-3" aria-hidden />
                  {reloadLabel ?? t('pelago.drafts.reloadDisk', 'Reload disk version')}
                </Button>
              ) : null}
              {onOverwriteMine ? (
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  disabled={saving || offline}
                  onClick={onOverwriteMine}
                >
                  {saving ? (
                    <Loader2
                      className="size-3 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : (
                    <Save className="size-3" aria-hidden />
                  )}
                  {overwriteLabel ?? t('pelago.drafts.overwriteMine', 'Overwrite with my draft')}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {!conflict && restored ? (
        <div
          data-pelago-draft-restored="true"
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/5 text-foreground',
            compact ? 'px-2.5 py-1.5 text-2xs' : 'px-3 py-2 text-2xs'
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <History className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate font-medium">
              {t('pelago.drafts.restoredAt', 'Restored unsaved draft (saved at {{time}})', {
                time: formatSavedClock(restored.savedAt, locale)
              })}
            </span>
          </span>
          {onDiscardRestored ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={saving}
              onClick={onDiscardRestored}
            >
              <Trash2 className="size-3" aria-hidden />
              {t('pelago.drafts.discardRestored', 'Discard restored draft')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {showSessionOnly ? (
        <div
          data-pelago-draft-session-only="true"
          className="flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-3xs text-muted-foreground"
        >
          <ShieldAlert className="size-3 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.drafts.sessionOnlyNotice',
              'No system keychain in this environment — drafts are protected for this session only.'
            )}
          </span>
        </div>
      ) : null}
    </div>
  )
}
