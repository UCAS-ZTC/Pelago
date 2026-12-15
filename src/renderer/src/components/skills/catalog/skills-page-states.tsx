import { useEffect, useState } from 'react'
import { ArrowUpRight, BookOpen, Download, FolderOpen, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { RailPageNotice } from '@/components/rail-page/RailPage'
import { readZtcSharedHub } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ZtcSharedSkillSummary } from '../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { openLocalSkillsFolder } from '../creation/CreateLocalSkillDialog'
import { SKILLS_PAGE_COLUMN } from './skills-page-column'

function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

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
          <div className="mt-0.5 size-4 shrink-0 animate-pulse rounded bg-muted/70" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-48 animate-pulse rounded bg-muted/70" />
            <div className="h-3 w-full max-w-lg animate-pulse rounded bg-muted/50" />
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
  onRetry
}: {
  detail?: string
  disabled: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="border-b border-destructive/30 bg-destructive/10">
      <div
        className={cn(SKILLS_PAGE_COLUMN, 'flex flex-wrap items-center justify-between gap-3 py-2')}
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

/** Pelago Direct shared skills banner/card listing `bots/_shared/skills` and linking directly to Shared Brain. */
export function PelagoSharedSkillsCard({
  runtimeTarget,
  refreshNonce = 0,
  onSharedSkillsDirResolved,
  onCreateLocalSkill
}: {
  runtimeTarget: RuntimeClientTarget | null
  refreshNonce?: number
  onSharedSkillsDirResolved?: (skillsDir: string | null) => void
  onCreateLocalSkill?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [localRetryNonce, setLocalRetryNonce] = useState(0)
  const [loadState, setLoadState] = useState<{
    target: RuntimeClientTarget | null
    status: 'loading' | 'ready' | 'error'
    skills: ZtcSharedSkillSummary[]
    folder: string | null
    error: string | null
  }>({ target: null, status: 'loading', skills: [], folder: null, error: null })

  useEffect(() => {
    if (!runtimeTarget) {
      onSharedSkillsDirResolved?.(null)
      return
    }
    let live = true
    setLoadState((prev) => ({
      target: runtimeTarget,
      status: 'loading',
      skills: prev.target === runtimeTarget ? prev.skills : [],
      folder: prev.target === runtimeTarget ? prev.folder : null,
      error: null
    }))
    void readZtcSharedHub(runtimeTarget)
      .then((hub) => {
        if (live) {
          const hubFolder = typeof hub?.folder === 'string' && hub.folder.trim() ? hub.folder : null
          setLoadState({
            target: runtimeTarget,
            status: 'ready',
            skills: Array.isArray(hub?.sharedSkills) ? hub.sharedSkills : [],
            folder: hubFolder,
            error: null
          })
          onSharedSkillsDirResolved?.(hubFolder ? joinDisplayPath(hubFolder, 'skills') : null)
        }
      })
      .catch((err: unknown) => {
        if (live) {
          setLoadState({
            target: runtimeTarget,
            status: 'error',
            skills: [],
            folder: null,
            error: err instanceof Error ? err.message : String(err)
          })
          onSharedSkillsDirResolved?.(null)
        }
      })
    return () => {
      live = false
    }
  }, [onSharedSkillsDirResolved, runtimeTarget, refreshNonce, localRetryNonce])

  const effectiveState = !runtimeTarget
    ? {
        status: 'offline' as const,
        skills: [] as ZtcSharedSkillSummary[],
        folder: null as string | null,
        error: null
      }
    : loadState.target === runtimeTarget
      ? loadState
      : {
          status: 'loading' as const,
          skills: [] as ZtcSharedSkillSummary[],
          folder: null as string | null,
          error: null
        }
  const sharedSkills = effectiveState.skills
  const sharedSkillsPath = effectiveState.folder
    ? joinDisplayPath(effectiveState.folder, 'skills')
    : null
  const isLocalHost = runtimeTarget?.kind === 'local'

  const openSharedBrainSkills = () => {
    const state = useAppStore.getState()
    if (state.activeView === 'skills') {
      state.closeSkillsPage()
    }
    useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'defaults' })
  }

  return (
    <div className={cn(SKILLS_PAGE_COLUMN, 'pb-3')} data-pelago-shared-skills-card="">
      <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-xs font-semibold text-foreground">
                  {t('pelago.skills.sharedTeamTitle', 'Pelago Team & Employee Skills')}
                </h2>
                {sharedSkills.length > 0 ? (
                  <Badge variant="secondary">
                    <span className="font-mono tabular-nums">{sharedSkills.length}</span>
                  </Badge>
                ) : null}
              </div>
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {t(
                  'pelago.skills.sharedTeamDesc',
                  'Shared skills in bots/_shared/skills are automatically inherited by Pelago Direct employees without installing external CLIs.'
                )}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {isLocalHost && sharedSkillsPath ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-pelago-shared-skills-open-folder=""
                onClick={() => void openLocalSkillsFolder(sharedSkillsPath)}
              >
                <FolderOpen className="size-3" aria-hidden="true" />
                <span>{t('pelago.skills.openFolder', 'Open Folder')}</span>
              </Button>
            ) : null}
            {isLocalHost && onCreateLocalSkill ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-pelago-shared-skills-create=""
                onClick={onCreateLocalSkill}
              >
                <Plus className="size-3" aria-hidden="true" />
                <span>{t('pelago.skills.createLocalSkill', 'Create Local Skill')}</span>
              </Button>
            ) : null}
            <Button type="button" size="xs" variant="outline" onClick={openSharedBrainSkills}>
              <span>{t('pelago.skills.openSharedBrainBtn', 'Open Shared Brain → Skills')}</span>
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {effectiveState.status === 'offline' ? (
          <p className="text-2xs text-muted-foreground" data-pelago-shared-skills-status="offline">
            {t('pelago.skills.sharedTeamOffline', 'Connect a host to load shared Pelago team skills.')}
          </p>
        ) : effectiveState.status === 'loading' && sharedSkills.length === 0 ? (
          <p
            className="text-2xs text-muted-foreground"
            role="status"
            data-pelago-shared-skills-status="loading"
          >
            {t('pelago.skills.sharedTeamLoading', 'Loading shared Pelago skills…')}
          </p>
        ) : effectiveState.status === 'error' ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive"
            role="alert"
            data-pelago-shared-skills-status="error"
          >
            <span className="min-w-0 flex-1 truncate">
              {t('pelago.skills.sharedTeamError', 'Could not load shared Pelago skills: {{detail}}', {
                detail: effectiveState.error ?? ''
              })}
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setLocalRetryNonce((n) => n + 1)}
            >
              {t('auto.components.skills.SkillsPage.retry', 'Retry')}
            </Button>
          </div>
        ) : sharedSkills.length > 0 ? (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {sharedSkills.map((skill) => (
              <div
                key={skill.folder || skill.name}
                className="flex flex-col gap-0.5 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-foreground">{skill.name}</span>
                  {skill.folder && skill.folder !== skill.name ? (
                    <code className="shrink-0 text-3xs text-muted-foreground">{skill.folder}</code>
                  ) : null}
                </div>
                {skill.description ? (
                  <p className="line-clamp-2 text-2xs text-muted-foreground">{skill.description}</p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** One page-level sentence instead of the same reason repeated on every row. */
export function SkillsRemoteShareNotice({ hostLabel }: { hostLabel: string }): React.JSX.Element {
  const t = useTranslate()
  return (
    <RailPageNotice>
      <p className="text-xs text-muted-foreground">
        {t(
          'auto.components.skills.SkillsPage.remoteShareNotice',
          'These skills live on {{host}}. Open Skills on that machine to share them.',
          { host: hostLabel }
        )}
      </p>
    </RailPageNotice>
  )
}
