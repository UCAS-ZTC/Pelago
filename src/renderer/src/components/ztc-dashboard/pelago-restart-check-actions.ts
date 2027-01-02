// Navigation & host dismissal RPC helpers for post-restart self-check items in the Home inbox.
import { openEventRule, openWorkflow } from '@/components/automations/overview/automatic-work-requests'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { requestFocusPipelineRun } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { openConnectedToolsPage } from '@/components/settings/navigation/open-connected-tools-page'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckReport
} from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { requestPelagoOrgRailNavigation } from '../pelago-org/pelago-org-rail-navigation'

export function openRestartCheckFindingTarget(
  finding: PelagoRestartCheckFinding,
  deps: {
    hostId: ExecutionHostId
    onNavigateSection: (section: ZtcDashboardSection) => void
  }
): void {
  const { actionTarget } = finding
  switch (actionTarget.kind) {
    case 'event_rule':
      openEventRule(actionTarget.ruleId)
      return
    case 'automation':
      openBotAutomation(deps.hostId, actionTarget.automationId, null)
      return
    case 'workflow':
      if (actionTarget.runId) {
        requestFocusPipelineRun(actionTarget.runId)
        deps.onNavigateSection('pipelines')
      } else {
        openWorkflow(actionTarget.pipelineId)
      }
      return
    case 'delegation':
      requestPelagoOrgRailNavigation({
        tab: 'approvals',
        focus: 'delegations',
        delegationId: actionTarget.delegationId
      })
      deps.onNavigateSection('org')
      return
    case 'approval':
      requestPelagoOrgRailNavigation({
        tab: 'approvals',
        focus: 'proposals',
        proposalId: actionTarget.proposalId
      })
      deps.onNavigateSection('org')
      return
    case 'org_department':
      requestPelagoOrgRailNavigation({
        tab: 'overview',
        jump: { kind: 'dept', id: actionTarget.deptId }
      })
      deps.onNavigateSection('org')
      return
    case 'org_employee':
      requestPelagoOrgRailNavigation({
        tab: 'overview',
        jump: { kind: 'bot', id: actionTarget.botId }
      })
      deps.onNavigateSection('org')
      return
    case 'storage_settings': {
      const store = useAppStore.getState()
      store.openSettingsTarget({ pane: 'advanced', repoId: null })
      store.openSettingsPage()
      return
    }
    case 'agents_settings': {
      const store = useAppStore.getState()
      store.openSettingsTarget({ pane: 'agents', repoId: null })
      store.openSettingsPage()
      return
    }
    case 'accounts_settings': {
      const store = useAppStore.getState()
      store.openSettingsTarget({ pane: 'accounts', repoId: null })
      store.openSettingsPage()
      return
    }
    case 'model_routing': {
      useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'models' })
      return
    }
    case 'employee_settings': {
      const store = useAppStore.getState()
      store.openSettingsTarget({ pane: 'bots', repoId: null, sectionId: actionTarget.botId })
      store.openSettingsPage()
      return
    }
    case 'company_tools': {
      const store = useAppStore.getState()
      if (actionTarget.subTab === 'vault') {
        store.openZtcDashboardPage('shared', { sharedTab: 'vault' })
      } else if (actionTarget.subTab === 'providers') {
        store.openZtcDashboardPage('integrations', { integrationsTab: 'providers' })
      } else if (actionTarget.toolId) {
        openConnectedToolsPage(ownBotHost().target, actionTarget.toolId)
      } else {
        store.openZtcDashboardPage('integrations', { integrationsTab: 'mcp' })
      }
    }
  }
}

export function dismissRestartCheckFindingRpc(
  params: { findingId: string; fingerprint: string },
  target: PelagoOrgRpcTarget
): Promise<PelagoRestartCheckReport> {
  return callRuntimeRpc(target, 'pelago.restartCheck.dismiss', params)
}
