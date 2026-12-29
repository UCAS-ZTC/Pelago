// Whether the IDE coding panel is talking to a local company employee whose vault can keep secrets.
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'

export function isPelagoIdeEmployeeHere(args: {
  hostId: ExecutionHostId
  selectedAgent: TuiAgent | null
  employeeBindingEnabled: boolean
  employees: readonly Bot[]
  selectedBotId: string | null
  workspaceBot: Bot | null
}): boolean {
  if (isWebClientLocation()) {
    return false
  }
  const target = structuredAgentSessionTargetForHost(args.hostId, args.selectedAgent)
  if (target?.kind !== 'local') {
    return false
  }
  if (
    args.employeeBindingEnabled &&
    args.selectedBotId &&
    args.employees.some(
      (bot) => bot.id === args.selectedBotId && bot.hostId === LOCAL_EXECUTION_HOST_ID
    )
  ) {
    return true
  }
  return (
    args.hostId === LOCAL_EXECUTION_HOST_ID &&
    args.workspaceBot?.hostId === LOCAL_EXECUTION_HOST_ID
  )
}
