// Which tools an employee sees at the entrance: the ones Pelago Direct would give the same employee in the same kind of
// chat, as far as they have moved here. What a call may do is decided at the call, not by this list.
import { isToolEntranceTool } from '../../../shared/ztc-bots/pelago-tool-entrance'
import { listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { ModelFabricIrTool } from '../../model-fabric/model-fabric-ir-types'
import type { EmployeeSession } from '../../employee-actions/employee-tool-context'
import { createPelagoDirectCollabServices } from '../../pelago-direct/pelago-direct-collab-services'
import { selectDirectCollabToolsForSession } from '../../pelago-direct/pelago-direct-collab-tool-defs'
import { defaultDirectToolRegistry } from '../../pelago-direct/pelago-direct-tool-registry'
import { toolsForDirectMode } from '../../pelago-direct/pelago-direct-tool-policy'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { EntranceMcpTool } from './tool-entrance-mcp'

const LOOKING_KINDS = new Set(['strict_read_only', 'read_only', 'web'])

export async function entranceToolsFor(
  runtime: OrcaRuntimeService,
  { bot, isIsolatedStep }: EmployeeSession,
  sessionId: string
): Promise<EntranceMcpTool[]> {
  const collab = createPelagoDirectCollabServices(runtime)
  const [web, policy, hasChatApp, departments] = await Promise.all([
    collab.readWebAccessPolicy?.(bot).catch(() => undefined),
    collab.readGovernancePolicy().catch(() => 'approval' as const),
    // What can't be read must not take a tool away.
    collab.hasChatApp?.().catch(() => true) ?? true,
    runtime.pelagoOrg.listDepartments().catch(() => [])
  ])
  const collabTools = selectDirectCollabToolsForSession({
    bot,
    isBotHomeSession: !isIsolatedStep,
    hasBoundPersona: isIsolatedStep,
    actsForOwner: true,
    hasCollabServices: true,
    policy,
    readOnlyMode: null,
    interactionMode: 'default',
    hasChatApp,
    hasSubordinates: listSubtreeBotIds(runtime.bots.list(), bot.id, departments).length > 0,
    isAutomationRunSession: collab.isAutomationRunSession?.(sessionId) === true
  })
  return toolsForDirectMode(null, 'default', [], collabTools, web?.enabled === true, true)
    .filter((tool) => isToolEntranceTool(tool.name))
    .map(entranceTool)
}

export const entranceTool = (tool: ModelFabricIrTool): EntranceMcpTool => ({
  name: tool.name,
  description: tool.description ?? '',
  inputSchema: tool.inputSchema as Record<string, unknown>,
  annotations: {
    readOnlyHint: LOOKING_KINDS.has(defaultDirectToolRegistry.get(tool.name)?.accessKind ?? '')
  }
})

/** What was asked, in a few words, for the message that brings the result. */
export function requestLabel(tool: string, args: Record<string, unknown>): string {
  const names = ['query', 'title', 'path', 'server', 'url', 'command', 'goal', 'task']
  const said = names.flatMap((name) => {
    const value = args[name]
    return typeof value === 'string' && value.trim() ? [value] : []
  })
  return inlineUntrusted([tool, ...said.slice(0, 2)].join(' \u00b7 '), 200)
}
