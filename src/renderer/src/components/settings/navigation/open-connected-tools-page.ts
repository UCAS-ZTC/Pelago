// Opens "Connected Tools" on its own page, at one tool if it is known, and on the computer the tool runs on.
import { setSharedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { createPendingRequest } from '@/lib/pending-request'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { openCompanyPage } from './open-company-page'

export const showConnectedToolRequest = createPendingRequest<{
  serverId: string | null
  environmentId: string | null
}>()

export function openConnectedToolsPage(target: RuntimeClientTarget, serverId?: string): void {
  openCompanyPage((store) => {
    setSharedPelagoHostId(getRuntimeTargetHostId(target))
    showConnectedToolRequest.request({
      serverId: serverId ?? null,
      environmentId: target.kind === 'environment' ? target.environmentId : null
    })
    store.openZtcDashboardPage('integrations', { integrationsTab: 'mcp' })
  })
}
