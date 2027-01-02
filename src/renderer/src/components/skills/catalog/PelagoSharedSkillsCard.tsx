// The skills all employees share (`bots/_shared/skills`): each opens with its text, and can be changed or removed.
import { useEffect, useState } from 'react'
import { FolderOpen, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { readZtcSharedHub } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { UNRESOLVED_OWNER_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { DiscoveredSkill } from '../../../../../shared/skills/discovery/skills'
import type { ZtcSharedSkillSummary } from '../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { openLocalSkillsFolder } from '../creation/CreateLocalSkillDialog'
import { SharedSkillRemoveButton } from './SharedSkillRemoveButton'
import { SkillDetailDialog } from './SkillDetailDialog'
import { SKILLS_PAGE_COLUMN } from './skills-page-column'

const EMPTY_AGENT_MAP: ReadonlyMap<string, string> = new Map()

function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

function isAbsoluteDisplayPath(candidate: string): boolean {
  return (
    candidate.startsWith('/') ||
    candidate.startsWith('\\\\') ||
    /^[A-Za-z]:[\\/]/.test(candidate)
  )
}

function extractDisplayFolderName(rawFolder: string | undefined): string {
  if (!rawFolder) {
    return ''
  }
  const parts = rawFolder.trim().split(/[\\/]+/).filter(Boolean)
  return parts.at(-1) ?? ''
}

function toSharedDiscoveredSkill(
  skill: ZtcSharedSkillSummary,
  sharedSkillsPath: string
): DiscoveredSkill {
  const rawFolder = (skill.folder || skill.name).trim()
  const directoryPath = isAbsoluteDisplayPath(rawFolder)
    ? rawFolder.replace(/[\\/]+$/, '')
    : joinDisplayPath(sharedSkillsPath, rawFolder)
  const slugKey = extractDisplayFolderName(rawFolder) || skill.name
  return {
    id: `pelago-shared:${slugKey}`,
    name: skill.name,
    description: skill.description || null,
    providers: ['agent-skills'],
    sourceKind: 'home',
    sourceLabel: 'bots/_shared/skills',
    rootPath: sharedSkillsPath,
    directoryPath,
    skillFilePath: joinDisplayPath(directoryPath, 'SKILL.md'),
    installed: true,
    updatedAt: null
  }
}

export function PelagoSharedSkillsCard({
  runtimeTarget,
  refreshNonce = 0,
  embedded = false,
  onSharedSkillsDirResolved,
  onCreateLocalSkill
}: {
  runtimeTarget: RuntimeClientTarget | null
  refreshNonce?: number
  embedded?: boolean
  onSharedSkillsDirResolved?: (skillsDir: string | null) => void
  onCreateLocalSkill?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [localRetryNonce, setLocalRetryNonce] = useState(0)
  const [activeSkill, setActiveSkill] = useState<DiscoveredSkill | null>(null)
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
          const hubFolder =
            typeof hub?.folder === 'string' && hub.folder.trim() ? hub.folder : null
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
  const ownerHostId = runtimeTarget
    ? getRuntimeTargetHostId(runtimeTarget)
    : UNRESOLVED_OWNER_HOST_ID

  const openSharedSkillDetail = (skill: ZtcSharedSkillSummary) => {
    if (sharedSkillsPath) {
      setActiveSkill(toSharedDiscoveredSkill(skill, sharedSkillsPath))
    }
  }

  const revealActiveSkill = async (): Promise<void> => {
    if (!activeSkill) {
      return
    }
    const result = await window.api.shell.openInFileManager(activeSkill.skillFilePath, ownerHostId)
    if (!result.ok) {
      toast.error(t('auto.components.skills.SkillsPage.995fde8337', 'Could not reveal skill file'))
    }
  }

  return (
    <div className={embedded ? 'w-full' : cn(SKILLS_PAGE_COLUMN, 'pb-3')} data-pelago-shared-skills-card="">
      <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-5 py-4 pelago-surface-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-[15px] font-semibold text-foreground">
                  {t('pelago.skills.sharedTeamTitle', 'Company Shared Skills')}
                </h2>
                {sharedSkills.length > 0 ? (
                  <Badge variant="secondary">
                    <span className="font-mono tabular-nums">{sharedSkills.length}</span>
                  </Badge>
                ) : null}
              </div>
              <p
                className="text-2xs leading-relaxed text-muted-foreground"
                title={sharedSkillsPath ?? 'bots/_shared/skills'}
              >
                {t(
                  'pelago.skills.sharedTeamDesc',
                  'A skill is a set of instructions employees follow when they do that kind of work. Skills in the company shared folder are used by all employees.'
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
                title={sharedSkillsPath}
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
                <span>{t('pelago.skills.createLocalSkill', 'New Skill')}</span>
              </Button>
            ) : null}
          </div>
        </div>

        {effectiveState.status === 'offline' ? (
          <p className="text-2xs text-muted-foreground" data-pelago-shared-skills-status="offline">
            {t('pelago.skills.sharedTeamOffline', 'Connect to this computer to load company shared skills.')}
          </p>
        ) : effectiveState.status === 'loading' && sharedSkills.length === 0 ? (
          <p
            className="text-2xs text-muted-foreground"
            role="status"
            data-pelago-shared-skills-status="loading"
          >
            {t('pelago.skills.sharedTeamLoading', 'Loading company shared skills…')}
          </p>
        ) : effectiveState.status === 'error' ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive"
            role="alert"
            data-pelago-shared-skills-status="error"
          >
            <span className="min-w-0 flex-1 truncate">
              {t('pelago.skills.sharedTeamError', 'Could not load company shared skills: {{detail}}', {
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
          <div className="@container">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-x-8 gap-y-1">
            {sharedSkills.map((skill) => {
              const folderSlug = extractDisplayFolderName(skill.folder)
              return (
                <div
                  key={skill.folder || skill.name}
                  className="group/skill relative -mx-2.5 rounded-lg hover:bg-accent/40"
                >
                  <button
                    type="button"
                    data-pelago-shared-skill-item={folderSlug || skill.name}
                    onClick={() => openSharedSkillDetail(skill)}
                    className="flex w-full cursor-pointer flex-col gap-0.5 rounded-lg py-2 pr-9 pl-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="max-w-full truncate text-[13px] font-medium text-foreground">
                      {skill.name}
                    </span>
                    {skill.description ? (
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {skill.description}
                      </span>
                    ) : null}
                  </button>
                  {isLocalHost ? (
                    <div className="absolute top-1.5 right-1.5">
                      <SharedSkillRemoveButton
                        skill={skill}
                        onChanged={() => setLocalRetryNonce((n) => n + 1)}
                      />
                    </div>
                  ) : null}
                </div>
              )
            })}
            </div>
          </div>
        ) : null}
      </div>

      <SkillDetailDialog
        skill={activeSkill}
        agentByRootPath={EMPTY_AGENT_MAP}
        ownerHostId={ownerHostId}
        shareable={false}
        deletable={false}
        deleteDisabledReason={null}
        onOpenChange={(open) => {
          if (!open) {
            setActiveSkill(null)
          }
        }}
        onReveal={() => void revealActiveSkill()}
        onSaved={() => setLocalRetryNonce((n) => n + 1)}
      />
    </div>
  )
}
