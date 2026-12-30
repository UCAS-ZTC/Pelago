// Runtime matching and workflow/actor checks for persistent standing permissions.
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoPipelineTriggerKind } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoStandingWhat } from '../../../shared/ztc-bots/pelago-standing-permission'
import type { MatterScope } from '../../pelago-direct/pelago-direct-matter-scope'
import { isSensitiveOrDestructiveMcpTool } from '../../pelago-direct/pelago-direct-mcp-readonly'
import type { PelagoDirectMcpToolMeta } from '../../pelago-direct/pelago-direct-mcp-schema'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botOfSession } from '../bot-session-tabs'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { pipelineRunMayUseTools } from '../pelago-pipelines/pelago-pipeline-signals'
import { stepOfSession } from '../pelago-pipelines/pelago-pipeline-tool-record'

export {
  allowStandingPermission,
  listAllStandingPermissions,
  revokeStandingPermission,
  type StandingPermissionDeps
} from './pelago-standing-permission-admin'
export {
  isToolServerAllowedWithoutAsking,
  serverStandingId,
  serviceCallHash,
  serviceStandingId
} from './pelago-standing-permission-use-buffer'

const STANDING_WORKFLOW_TRIGGERS: ReadonlySet<PelagoPipelineTriggerKind> = new Set([
  'owner',
  'bot',
  'schedule'
])

export type StandingPermissionMatch = {
  id: string
  botId: string | null
  what: PelagoStandingWhat
}

/** True when `sessionId` is a workflow step triggered by an external event or untrusted trigger. */
export async function isExternalEventWorkflowSession(
  runtime: Pick<OrcaRuntimeService, 'pelagoPipelines'>,
  sessionId: string
): Promise<boolean> {
  const mainSessionId = mainSessionOf(sessionId)
  const step = stepOfSession(mainSessionId) ?? stepOfSession(sessionId)
  if (!step) {
    return false
  }
  const run = await runtime.pelagoPipelines
    ?.store?.()
    .getRun(step.runId)
    .catch(() => null)
  if (!run) {
    return true
  }
  return !pipelineRunMayUseTools(run) || !STANDING_WORKFLOW_TRIGGERS.has(run.triggerKind)
}

/** Resolves the employee standing permissions apply to; a sub-agent uses its main agent's employee. */
export function resolveStandingActorBot(
  runtime: Pick<OrcaRuntimeService, 'bots'>,
  sessionId: string,
  botId?: string
): { id: string; name: string } | null {
  const bots = runtime.bots?.enabled?.() === false ? [] : (runtime.bots?.list?.() ?? [])
  const mainSessionId = mainSessionOf(sessionId)
  if (mainSessionId !== sessionId && runtime.bots?.enabled?.() !== false) {
    const mainBot = botOfSession(runtime.bots, mainSessionId)
    if (mainBot) {
      return { id: mainBot.id, name: mainBot.name }
    }
  }
  if (botId && botId !== '__bot__') {
    const byId = bots.find((entry) => entry.id === botId)
    return byId ? { id: byId.id, name: byId.name } : { id: botId, name: botId }
  }
  const bySession =
    runtime.bots?.enabled?.() === false ? null : botOfSession(runtime.bots, sessionId)
  return bySession ? { id: bySession.id, name: bySession.name } : null
}

export async function matchStandingPermissionForCall(
  runtime: OrcaRuntimeService,
  input: {
    sessionId: string
    botId?: string
    turnId?: string
    actsForOwner?: boolean
    matterScope: MatterScope
    mcpMeta?: PelagoDirectMcpToolMeta
    governancePolicy: PelagoGovernancePolicy
  }
): Promise<StandingPermissionMatch | null> {
  if (input.governancePolicy === 'approval' || input.actsForOwner !== true) {
    return null
  }
  if (input.matterScope.kind !== 'work' && input.matterScope.kind !== 'tool') {
    return null
  }
  if (await isExternalEventWorkflowSession(runtime, input.sessionId)) {
    return null
  }
  const actor = resolveStandingActorBot(runtime, input.sessionId, input.botId)
  const effectiveBotId = actor?.id ?? null

  if (input.matterScope.kind === 'work') {
    if (hasTurnReadExternalContent(input.sessionId, input.turnId)) {
      return null
    }
    const rows = (await runtime.pelagoOrg.listStandingPermissions?.().catch(() => [])) ?? []
    const exact = effectiveBotId
      ? rows.find((row) => row.kind === 'work' && row.botId === effectiveBotId)
      : undefined
    const hit = exact ?? rows.find((row) => row.kind === 'work' && row.botId === null)
    if (!hit) {
      return null
    }
    runtime.pelagoOrg.recordStandingPermissionUse?.(hit.id)
    return { id: hit.id, botId: hit.botId, what: { kind: 'work' } }
  }

  const { mcpMeta } = input
  if (
    !mcpMeta ||
    isSensitiveOrDestructiveMcpTool(mcpMeta) ||
    mcpMeta.serverSource === 'bot' ||
    !mcpMeta.serverId ||
    !mcpMeta.serverDigest
  ) {
    return null
  }
  const rows = (await runtime.pelagoOrg.listStandingPermissions?.().catch(() => [])) ?? []
  const candidates = rows.filter(
    (row) =>
      row.kind === 'tool' &&
      row.serverId === mcpMeta.serverId &&
      row.serverDigest === mcpMeta.serverDigest &&
      (row.toolName === null || row.toolName === mcpMeta.rawToolName) &&
      (row.botId === null || (effectiveBotId !== null && row.botId === effectiveBotId))
  )
  const hit =
    candidates.find((r) => r.toolName === mcpMeta.rawToolName && r.botId === effectiveBotId) ??
    candidates.find((r) => r.toolName === mcpMeta.rawToolName && r.botId === null) ??
    candidates.find((r) => r.toolName === null && r.botId === effectiveBotId) ??
    candidates[0]
  if (!hit) {
    return null
  }
  runtime.pelagoOrg.recordStandingPermissionUse?.(hit.id)
  return {
    id: hit.id,
    botId: hit.botId,
    what: {
      kind: 'tool',
      serverId: hit.serverId!,
      serverName: hit.serverName || mcpMeta.serverTitle || mcpMeta.serverName,
      tool: hit.toolName
    }
  }
}
