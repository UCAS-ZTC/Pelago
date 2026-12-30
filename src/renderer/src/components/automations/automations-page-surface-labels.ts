// Selected detail-pane repo & workspace display label helpers for AutomationsPageSurface.
import type { Translate } from '@/i18n/use-translate'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { automationTargetLabel } from './authoring/automation-bot-target-label'
import { automationProjectName } from './listing/automation-list-row-identity'

export function resolveSelectedAutomationRepoLabel(input: {
  selected: Automation | null
  selectedRepo: Repo | null | undefined
  bots: readonly Bot[]
  repoMap: Map<string, Repo>
  servedByRecoveryHost: boolean
  t: Translate
}): string {
  const { selected, selectedRepo, bots, repoMap, servedByRecoveryHost, t } = input
  if (selected?.bot) {
    return automationTargetLabel(selected, selectedRepo, bots)
  }
  return (
    (selected && automationProjectName(selected, selectedRepo, repoMap, servedByRecoveryHost)) ??
    t('auto.components.automations.AutomationsPage.13118faadf', 'Unknown project')
  )
}

export function resolveSelectedAutomationWorkspaceLabel(input: {
  selected: Automation | null
  selectedWorktree: Worktree | null | undefined
  t: Translate
}): string {
  const { selected, selectedWorktree, t } = input
  if (selected?.workspaceMode === 'new_per_run') {
    return t('auto.components.automations.AutomationsPage.cd8397cc32', 'New workspace each run')
  }
  return (
    selectedWorktree?.displayName ??
    t('auto.components.automations.AutomationsPage.missingWorkspace', 'Missing workspace')
  )
}
