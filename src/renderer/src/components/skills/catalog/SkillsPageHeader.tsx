import { Download, History, Link2, Plus, Share2, Trash2 } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  RailPageHeader,
  RailPageMoreMenu,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { SkillsSourcesPopover } from './SkillsSourcesPopover'
import type { SkillSourceInventoryEntry } from './skill-source-inventory'

export function SkillsPageHeader({
  skillCount,
  sourceEntries,
  scannedSourceCount,
  hostLabel,
  onClose,
  refreshing,
  onRefresh,
  onStartShare,
  deleteSupported,
  deleteUnsupportedReason,
  onStartDelete,
  onInstallFromLink,
  onCreateLocalSkill,
  onManageInstalls,
  onOpenSharedLinks,
  cloudCompatEnabled
}: {
  skillCount: number | null
  refreshing: boolean
  onRefresh: () => void
  sourceEntries: readonly SkillSourceInventoryEntry[]
  scannedSourceCount: number
  hostLabel: string | null
  onClose: () => void
  onStartShare: () => void
  /** Disable deletion with a reason until the target and host capability are known. */
  deleteSupported: boolean
  deleteUnsupportedReason: string | null
  onStartDelete: () => void
  onInstallFromLink: () => void
  onCreateLocalSkill?: () => void
  onManageInstalls: () => void
  onOpenSharedLinks: () => void
  cloudCompatEnabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const storeCloudCompat = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const sharingEnabled = cloudCompatEnabled ?? storeCloudCompat
  const installLabel = t('auto.components.skills.SkillsPage.aee7b99cc6', 'Install from link')
  const createLocalLabel = t('pelago.skills.createLocalSkill', 'Create Local Skill')
  const shareLabel = t(
    'auto.components.skills.SkillShareSelectionControls.01c5a15e02',
    'Share skills'
  )
  return (
    <RailPageHeader
      title={t('auto.components.skills.SkillsPage.f43ad6edf3', 'Skills')}
      count={skillCount}
      close={{
        label: t('auto.components.skills.SkillsPage.closeSkills', 'Close skills'),
        tooltip: t('auto.components.skills.SkillsPage.closeTooltip', 'Close · Esc'),
        onClose
      }}
      scope={
        <>
          {sourceEntries.length > 0 ? (
            <SkillsSourcesPopover entries={sourceEntries} scannedCount={scannedSourceCount} />
          ) : null}
          {hostLabel ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground" title={hostLabel}>
              {hostLabel}
            </span>
          ) : null}
        </>
      }
      actions={
        <>
          <RailPageRefreshButton
            label={t('auto.components.skills.SkillsPage.cb142070b4', 'Refresh')}
            busy={refreshing}
            onRefresh={onRefresh}
          />
          {sharingEnabled ? (
            <RailPageSecondaryButton
              icon={<Share2 className="size-3.5" />}
              label={shareLabel}
              aria-label={shareLabel}
              onClick={onStartShare}
            />
          ) : null}
          <RailPageMoreMenu>
            {sharingEnabled ? (
              <DropdownMenuItem onSelect={onManageInstalls}>
                <History />
                {t('auto.components.skills.SkillsPage.c13b82793c', 'Manage installs')}
              </DropdownMenuItem>
            ) : null}
            {sharingEnabled ? (
              <DropdownMenuItem onSelect={onOpenSharedLinks}>
                <Link2 />
                {t('auto.components.skills.SkillsPage.sharedLinks', 'Shared links')}
              </DropdownMenuItem>
            ) : null}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="pointer-events-auto block">
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!deleteSupported}
                    onSelect={onStartDelete}
                  >
                    <Trash2 />
                    {t('auto.components.skills.SkillsPage.deleteSkills', 'Delete skills…')}
                  </DropdownMenuItem>
                </span>
              </TooltipTrigger>
              {deleteSupported || !deleteUnsupportedReason ? null : (
                <TooltipContent side="left" sideOffset={4}>
                  {deleteUnsupportedReason}
                </TooltipContent>
              )}
            </Tooltip>
          </RailPageMoreMenu>
          {sharingEnabled ? (
            <RailPagePrimaryButton
              icon={<Download className="size-3.5" />}
              label={installLabel}
              aria-label={installLabel}
              onClick={onInstallFromLink}
            />
          ) : null}
          {onCreateLocalSkill ? (
            sharingEnabled ? (
              <RailPageSecondaryButton
                icon={<Plus className="size-3.5" />}
                label={createLocalLabel}
                aria-label={createLocalLabel}
                onClick={onCreateLocalSkill}
              />
            ) : (
              <RailPagePrimaryButton
                icon={<Plus className="size-3.5" />}
                label={createLocalLabel}
                aria-label={createLocalLabel}
                onClick={onCreateLocalSkill}
              />
            )
          ) : null}
        </>
      }
    />
  )
}
