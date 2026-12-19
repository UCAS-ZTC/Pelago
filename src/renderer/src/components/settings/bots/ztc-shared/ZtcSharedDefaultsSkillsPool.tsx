// Shared Skills Pool header, folder opener, badges, and local skill creation dialog for ZtcSharedDefaultsTab.
import { useState } from 'react'
import { FolderOpen, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  CreateLocalSkillDialog,
  openLocalSkillsFolder
} from '@/components/skills/creation/CreateLocalSkillDialog'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcSharedSkillSummary } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'

export function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

export function ZtcSharedDefaultsSkillsPool({
  folder,
  sharedSkills,
  isLocalHost,
  offline,
  onSkillsChanged
}: {
  folder: string
  sharedSkills: readonly ZtcSharedSkillSummary[]
  isLocalHost: boolean
  offline: boolean
  onSkillsChanged?: () => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [createSkillOpen, setCreateSkillOpen] = useState(false)
  const skillsPath = joinDisplayPath(folder, 'skills')

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {t('ztc.shared.defaults.skillsPoolTitle', 'Shared Skills Pool')}
        </p>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {isLocalHost ? (
            <button
              type="button"
              data-ztc-shared-skills-open-folder=""
              disabled={offline}
              title={t('pelago.skills.openSharedFolder', 'Open Shared Folder')}
              onClick={() => void openLocalSkillsFolder(skillsPath)}
              className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FolderOpen className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{skillsPath}</span>
            </button>
          ) : (
            <span
              className="flex min-w-0 max-w-full items-center gap-1 font-mono text-2xs text-muted-foreground"
              title={skillsPath}
            >
              <FolderOpen className="size-3 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-all">{skillsPath}</span>
            </span>
          )}
          {isLocalHost ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-ztc-shared-skills-create=""
              disabled={offline}
              onClick={() => setCreateSkillOpen(true)}
            >
              <Plus className="size-3" aria-hidden="true" />
              <span>{t('pelago.skills.createLocalSkill', 'Create Local Skill')}</span>
            </Button>
          ) : null}
        </div>
      </div>
      {sharedSkills.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
          {t(
            'ztc.shared.defaults.skillsPoolEmpty',
            'Create a local skill or drop any <skill-name>/SKILL.md folder into {{path}} to auto-link it into every bot at launch.',
            { path: skillsPath }
          )}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {sharedSkills.map((skill) => (
            <Badge
              key={skill.folder}
              variant="secondary"
              className="max-w-full"
              title={skill.description}
            >
              <span className="truncate">{skill.name}</span>
            </Badge>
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
