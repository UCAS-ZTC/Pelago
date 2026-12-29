// Default local skill projects checklist card for ZtcSharedDefaultsTab.
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'

function isDegenerateRepoLabel(value: string | undefined): boolean {
  const trimmed = value?.trim() ?? ''
  return !trimmed || trimmed === '.' || trimmed === '..'
}

export function formatRepoSkillLabel(repo: { id: string; displayName?: string; path: string }): string {
  if (!isDegenerateRepoLabel(repo.displayName)) {
    return repo.displayName!.trim()
  }
  const lastSegment = repo.path
    .split(/[\\/]+/)
    .findLast((segment) => segment && segment !== '.' && segment !== '..')
  if (lastSegment) {
    const cleaned = lastSegment.endsWith('.git') ? lastSegment.slice(0, -4) : lastSegment
    return isDegenerateRepoLabel(cleaned) ? lastSegment : cleaned
  }
  return repo.id
}

export function ZtcSharedDefaultsProjectsSection({
  repos,
  selectedProjects,
  frameless,
  disabled,
  onToggle
}: {
  repos: readonly { id: string; displayName?: string; path: string }[]
  selectedProjects: ReadonlySet<string>
  frameless: boolean
  disabled: boolean
  onToggle: (repoId: string, checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      className={
        frameless
          ? 'space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card'
          : 'space-y-2 py-3'
      }
    >
      <div className="space-y-0.5">
        <p className="text-sm font-medium text-foreground">
          {t('ztc.shared.defaults.defaultSkillProjects', 'Default skill projects')}
        </p>
        <p className="max-w-[72ch] text-xs leading-relaxed text-muted-foreground">
          {t(
            'ztc.shared.defaults.defaultSkillProjectsDesc',
            'Checked repositories have their skills linked automatically for every new employee.'
          )}
        </p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2">
        {repos.map((repo) => {
          const checked = selectedProjects.has(repo.id)
          return (
            <label
              key={repo.id}
              title={repo.path}
              className={
                checked
                  ? 'flex min-w-0 max-w-full cursor-pointer items-start gap-2.5 rounded-lg border border-primary/50 bg-accent/60 px-3 py-2.5 text-xs font-medium text-accent-foreground transition-colors'
                  : 'flex min-w-0 max-w-full cursor-pointer items-start gap-2.5 rounded-lg border border-border/75 bg-muted/20 px-3 py-2.5 text-xs text-foreground transition-colors hover:bg-muted/45 pelago-inset-well'
              }
            >
              <Checkbox
                className="mt-0.5 shrink-0"
                checked={checked}
                disabled={disabled}
                onCheckedChange={(value) => onToggle(repo.id, value === true)}
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block truncate font-medium">{formatRepoSkillLabel(repo)}</span>
                <span className="block truncate font-mono text-3xs font-normal text-muted-foreground">
                  {repo.path}
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
