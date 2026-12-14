// Consumes deep-link skill share / shared-view intents while enforcing pelagoCloudCompatEnabled quarantine.
import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import type { SkillsFilterState } from '../catalog/skills-filter'
import type { SkillsPageView } from '../catalog/skills-page-view'

export function useSkillsPageCloudDeepLinks({
  cloudCompatEnabled,
  resetFilters,
  onOpenSharedView,
  onOpenInstallLink
}: {
  cloudCompatEnabled: boolean
  resetFilters: SkillsFilterState
  onOpenSharedView: (view: SkillsPageView, filters: SkillsFilterState) => void
  onOpenInstallLink: (link: string) => void
}): void {
  const pendingSkillShareId = useAppStore((s) => s.pendingSkillShareId)
  const clearPendingSkillShare = useAppStore((s) => s.clearPendingSkillShare)
  const pendingSkillsSharedView = useAppStore((s) => s.pendingSkillsSharedView)
  const clearPendingSkillsSharedView = useAppStore((s) => s.clearPendingSkillsSharedView)

  useEffect(() => {
    if (pendingSkillsSharedView) {
      if (cloudCompatEnabled) {
        onOpenSharedView('shared', resetFilters)
      }
      clearPendingSkillsSharedView()
    }
    if (pendingSkillShareId) {
      if (cloudCompatEnabled) {
        onOpenInstallLink(`https://app.orca.dev/skills/share/${pendingSkillShareId}`)
      }
      clearPendingSkillShare()
    }
  }, [
    clearPendingSkillShare,
    clearPendingSkillsSharedView,
    cloudCompatEnabled,
    onOpenInstallLink,
    onOpenSharedView,
    pendingSkillShareId,
    pendingSkillsSharedView,
    resetFilters
  ])
}
