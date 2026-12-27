import { BookOpen, Download, Plus, RefreshCw } from 'lucide-react'
import { RailPageNotice } from '@/components/rail-page/RailPage'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { SKILLS_PAGE_COLUMN } from './skills-page-column'

export { PelagoSharedSkillsCard } from './PelagoSharedSkillsCard'

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7]

export function SkillsListSkeleton(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div>
      <p
        className="px-(--rail-page-gutter) py-2 text-xs text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        {t('auto.components.skills.SkillsPage.cd7893fbc1', 'Scanning skills')}
      </p>
      {SKELETON_ROWS.map((row) => (
        <div
          key={row}
          className="flex items-start gap-3 border-b border-border/50 px-(--rail-page-gutter) py-2.5"
        >
          <div className="mt-0.5 size-4 shrink-0 animate-pulse rounded bg-foreground/[0.08] dark:bg-foreground/[0.10]" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-48 animate-pulse rounded bg-foreground/[0.08] dark:bg-foreground/[0.10]" />
            <div className="h-3 w-full max-w-lg animate-pulse rounded bg-foreground/[0.08] dark:bg-foreground/[0.10]" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function SkillsNoMatchesState({
  onClearFilters
}: {
  onClearFilters: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-sm flex-col items-center gap-2 rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
        <p className="text-sm font-semibold text-foreground">
          {t('auto.components.skills.SkillsPage.6a62a0168c', 'No matches')}
        </p>
        <p className="max-w-sm text-xs leading-5 text-muted-foreground">
          {t(
            'auto.components.skills.SkillsPage.08a321a984',
            'No skill matches the current search and filters.'
          )}
        </p>
        <Button variant="outline" size="sm" className="mt-1" onClick={onClearFilters}>
          {t('auto.components.skills.SkillsPage.clearFilters', 'Clear filters')}
        </Button>
      </div>
    </div>
  )
}

export function SkillsEmptyState({
  onRefresh,
  onInstallFromLink,
  onCreateLocalSkill
}: {
  onRefresh: () => void
  onInstallFromLink?: () => void
  onCreateLocalSkill?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-card p-7 text-center shadow-xs">
        <div className="flex size-11 items-center justify-center rounded-xl border border-border/80 bg-muted/45 text-muted-foreground">
          <BookOpen className="size-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">
            {t('auto.components.skills.SkillsPage.4acd6d68ec', 'No skills found')}
          </h2>
          <p className="max-w-sm text-xs leading-5 text-muted-foreground">
            {onInstallFromLink
              ? t(
                  'auto.components.skills.SkillsPage.emptyCopy',
                  'The scanned skill folders are empty. Install a shared bundle, or refresh after adding a skill.'
                )
              : t(
                  'pelago.skills.emptyLocalCopy',
                  'The scanned skill folders are empty. Create a local skill or add one to your shared skills folder, then refresh.'
                )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onCreateLocalSkill ? (
            <Button variant="default" size="sm" onClick={onCreateLocalSkill}>
              <Plus className="size-4" aria-hidden="true" />
              {t('pelago.skills.createLocalSkill', 'Create Local Skill')}
            </Button>
          ) : null}
          {onInstallFromLink ? (
            <Button variant="outline" size="sm" onClick={onInstallFromLink}>
              <Download className="size-4" aria-hidden="true" />
              {t('auto.components.skills.SkillsPage.aee7b99cc6', 'Install from link')}
            </Button>
          ) : null}
          <Button
            variant={onInstallFromLink || onCreateLocalSkill ? 'ghost' : 'outline'}
            size="sm"
            onClick={onRefresh}
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            {t('auto.components.skills.SkillsPage.cb142070b4', 'Refresh')}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function SkillsScanErrorBand({
  detail,
  disabled,
  embedded = false,
  onRetry
}: {
  detail?: string
  disabled: boolean
  embedded?: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      className={
        embedded
          ? 'rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5'
          : 'border-b border-destructive/30 bg-destructive/10'
      }
    >
      <div
        className={cn(
          !embedded && SKILLS_PAGE_COLUMN,
          'flex flex-wrap items-center justify-between gap-3',
          !embedded && 'py-2'
        )}
      >
        {/* Announce the detail with the headline. */}
        <div className="min-w-0 flex-1" role="alert">
          <p className={cn('text-xs text-destructive', detail && 'font-medium')}>
            {t('auto.components.skills.SkillsPage.ea72d6185b', 'Could not scan skills')}
          </p>
          {detail ? (
            // Preserve multi-line git and SSH errors.
            <p className="whitespace-pre-line break-words text-xs leading-snug text-destructive">
              {detail}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="outline" size="xs" disabled={disabled} onClick={onRetry}>
          {t('auto.components.skills.SkillsPage.retry', 'Retry')}
        </Button>
      </div>
    </div>
  )
}

/** One page-level sentence instead of the same reason repeated on every row. */
export function SkillsRemoteShareNotice({
  hostLabel,
  embedded = false
}: {
  hostLabel: string
  embedded?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const content = (
    <p className="text-xs text-muted-foreground">
      {t(
        'auto.components.skills.SkillsPage.remoteShareNotice',
        'These skills live on {{host}}. Open Skills on that machine to share them.',
        { host: hostLabel }
      )}
    </p>
  )
  return embedded ? <div>{content}</div> : <RailPageNotice>{content}</RailPageNotice>
}
