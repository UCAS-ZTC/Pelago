// Shared Skills Pool header, folder opener, badges, and local skill creation dialog for ZtcSharedDefaultsTab.
import { useState } from 'react'
import { FolderOpen, Plus, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  CreateLocalSkillDialog,
  openLocalSkillsFolder
} from '@/components/skills/creation/CreateLocalSkillDialog'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ZtcSharedBotDefaults,
  ZtcSharedSkillSummary
} from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { CompanySkillAudiencePicker } from './CompanySkillAudiencePicker'
import { useCompanyPeople } from './use-company-people'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

export function ZtcSharedDefaultsSkillsPool({
  folder,
  sharedSkills,
  isLocalHost,
  offline,
  defaults,
  target,
  onUpdated,
  onSkillsChanged
}: {
  folder: string
  sharedSkills: readonly ZtcSharedSkillSummary[]
  isLocalHost: boolean
  offline: boolean
  defaults: ZtcSharedBotDefaults
  target?: ZtcSharedRuntimeTarget
  onUpdated: (next: ZtcSharedBotDefaults) => void
  onSkillsChanged?: () => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [createSkillOpen, setCreateSkillOpen] = useState(false)
  const skillsPath = joinDisplayPath(folder, 'skills')
  const people = useCompanyPeople(target, !offline && sharedSkills.length > 0)

  return (
    <div className="flex flex-1 flex-col gap-3 rounded-xl border border-border bg-card p-4 pelago-surface-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <p className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            {t('ztc.shared.defaults.skillsPoolTitle', 'Shared Skills Pool')}
          </p>
          <Badge variant="secondary">
            <span className="tabular-nums">
              {t('pelago.shared.defaults.skillsCount', '{{count}} skills', {
                count: sharedSkills.length
              })}
            </span>
          </Badge>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {isLocalHost ? (
            <button
              type="button"
              data-ztc-shared-skills-open-folder=""
              disabled={offline}
              title={skillsPath}
              onClick={() => void openLocalSkillsFolder(skillsPath)}
              className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md bg-muted/40 px-2 py-1 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FolderOpen className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {t('pelago.skills.openSharedFolder', 'Open Shared Folder')}
              </span>
            </button>
          ) : (
            <span
              className="flex min-w-0 max-w-full items-center gap-1 rounded-md bg-muted/40 px-2 py-1 text-2xs text-muted-foreground"
              title={skillsPath}
            >
              <FolderOpen className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {t('pelago.skills.sharedFolderLabel', 'Shared folder')}
              </span>
            </span>
          )}
          {isLocalHost && sharedSkills.length > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-ztc-shared-skills-create=""
              disabled={offline}
              onClick={() => setCreateSkillOpen(true)}
            >
              <Plus className="size-3" aria-hidden="true" />
              <span>{t('pelago.skills.createLocalSkill', 'New Skill')}</span>
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-2xs leading-relaxed text-muted-foreground">
        {t(
          'pelago.skills.personalNotForEmployees',
          'Skills you installed for yourself are not given to employees. Add the ones they should use here.'
        )}
      </p>
      {sharedSkills.length === 0 ? (
        <div className="flex min-h-[10rem] flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-border/75 px-6 py-8 text-center pelago-empty-stage pelago-inset-well">
          <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
            <Sparkles className="size-5" aria-hidden="true" />
          </div>
          <p
            className="max-w-[48ch] text-xs leading-relaxed text-muted-foreground"
            title={skillsPath}
          >
            {t(
              'ztc.shared.defaults.skillsPoolEmpty',
              'No shared skills yet. Click "New Skill" below, or place a skill folder into the company shared folder so every employee can use it.'
            )}
          </p>
          {isLocalHost ? (
            <Button
              type="button"
              size="xs"
              data-ztc-shared-skills-create=""
              disabled={offline}
              onClick={() => setCreateSkillOpen(true)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{t('pelago.skills.createLocalSkill', 'New Skill')}</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2.5">
          {sharedSkills.map((skill) => (
            <div
              key={skill.folder}
              className="flex min-w-0 flex-col gap-1 rounded-lg border border-border/75 bg-muted/20 px-3 py-2.5 pelago-inset-well"
              title={skill.description}
            >
              <span className="truncate text-xs font-medium text-foreground">{skill.name}</span>
              {skill.description ? (
                <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                  {skill.description}
                </p>
              ) : null}
              <span className="truncate font-mono text-3xs text-muted-foreground/80">
                {skill.folder}
              </span>
              {skill.entry ? (
                <CompanySkillAudiencePicker
                  skill={skill.entry}
                  name={skill.name}
                  audiences={defaults.skillAudiences ?? []}
                  people={people}
                  target={target}
                  disabled={offline}
                  onUpdated={onUpdated}
                />
              ) : null}
            </div>
          ))}
        </div>
      )}
      {isLocalHost ? (
        <CreateLocalSkillDialog
          open={createSkillOpen}
          onOpenChange={setCreateSkillOpen}
          sharedSkillsDir={skillsPath}
          defaultScope="shared"
          onCreated={() => void onSkillsChanged?.()}
        />
      ) : null}
    </div>
  )
}
