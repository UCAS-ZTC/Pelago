import { SkillShareDialog } from './sharing/SkillShareDialog'
import { SkillInstallDialog } from './installation/SkillInstallDialog'
import { SkillInstallManagementDialog } from './installation/SkillInstallManagementDialog'
import { CreateLocalSkillDialog } from './creation/CreateLocalSkillDialog'
import type { DiscoveredSkill } from '../../../../shared/skills/discovery/skills'

export function SkillsPageDialogs({
  shareSkills,
  installLink,
  installOpen,
  managementOpen,
  createSkillOpen,
  createSkillDefaultScope,
  sharedSkillsDir,
  onCloseShare,
  onInstallOpenChange,
  onManagementOpenChange,
  onCreateSkillOpenChange,
  onSkillCreated
}: {
  shareSkills: DiscoveredSkill[]
  installLink: string
  installOpen: boolean
  managementOpen: boolean
  createSkillOpen: boolean
  createSkillDefaultScope: 'project' | 'shared'
  sharedSkillsDir: string | null
  onCloseShare: () => void
  onInstallOpenChange: (open: boolean) => void
  onManagementOpenChange: (open: boolean) => void
  onCreateSkillOpenChange: (open: boolean) => void
  onSkillCreated: () => void
}): React.JSX.Element {
  return (
    <>
      <SkillShareDialog
        skills={shareSkills}
        open={shareSkills.length > 0}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            onCloseShare()
          }
        }}
      />
      <SkillInstallDialog
        key={installLink || 'manual-install'}
        open={installOpen}
        initialLink={installLink}
        onOpenChange={onInstallOpenChange}
      />
      <SkillInstallManagementDialog open={managementOpen} onOpenChange={onManagementOpenChange} />
      <CreateLocalSkillDialog
        open={createSkillOpen}
        onOpenChange={onCreateSkillOpenChange}
        sharedSkillsDir={sharedSkillsDir}
        defaultScope={createSkillDefaultScope}
        onCreated={onSkillCreated}
      />
    </>
  )
}
