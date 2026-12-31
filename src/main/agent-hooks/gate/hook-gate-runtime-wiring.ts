// Production session enrollment & Company Mode governance policy wiring for External CLI PreToolUse gates.
import type { Bot } from '../../../shared/bot-types'
import { PELAGO_SCRUB_SAFE_GATE_ENV } from '../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { WorkspaceLineage } from '../../../shared/worktree/lineage-types'
import { worktreesUnderHomes } from '../../bots/bot-handed-workspaces'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { AgentHookServer } from '../server/agent-hook-server'
import {
  isReadOnlyAllowedExternalTool,
  type ExternalCliGateApprovalRequest,
  type ExternalCliGatePolicyDecision,
  type ExternalCliGatePolicyEvaluator
} from './external-cli-pre-tool-use-policy'
import {
  buildHookGatePtyEnv,
  type HookGateBoundAgent,
  type HookGateSessionBinding
} from './hook-gate-session-tokens'

export const HOOK_GATE_WSL_ENV_KEYS = [
  'PELAGO_HOOK_GATE_TOKEN',
  PELAGO_SCRUB_SAFE_GATE_ENV,
  'PELAGO_HOOK_FAIL_POLICY',
  'PELAGO_HOOK_SESSION_ID',
  'PELAGO_COMPANY_GOVERNED',
  'PELAGO_EMPLOYEE_READONLY'
] as const

const HIGH_RISK_AUTONOMOUS_SHELL_TOOL_RE = /^(?:bash|shell|run_shell|run_command|execute_command|terminal)$/i
const HIGH_RISK_AUTONOMOUS_CMD_RE =
  /(?:^|[\s;&|`(])(?:rm\s+-rf|git\s+push|git\s+reset\s+--hard|git\s+clean|npm\s+publish|pnpm\s+publish|docker\s+push|kubectl\s+(?:apply|delete)|terraform\s+(?:apply|destroy)|curl\b|wget\b|ssh\b|scp\b|sudo\b)/i

export type HookGateBotStore = {
  getBots?: () => readonly Bot[]
  getAllWorkspaceLineage?: () => Record<string, WorkspaceLineage>
}

export type HookGateRuntimeLookup = {
  bots?: { list: () => readonly Bot[] }
  lookAround?: {
    botOfLook: (sessionId: string) => unknown
    botOfTidyUp: (sessionId: string) => unknown
  } | null
}

/** Infers the external CLI agent bound to a launch, or `'any'` for an interactive shell pane. */
export function resolveExternalCliGateAgent(
  launchAgent?: string,
  launchCommand?: string
): HookGateBoundAgent {
  const normalized = launchAgent?.trim().toLowerCase()
  if (normalized === 'claude' || normalized === 'codex' || normalized === 'grok') {
    return normalized
  }
  const cmd = launchCommand?.trim() ?? ''
  if (/(?:^|[\s/\\])claude(?:\.exe|\.cmd)?(?:\s|$)/i.test(cmd)) {
    return 'claude'
  }
  if (/(?:^|[\s/\\])codex(?:\.exe|\.cmd)?(?:\s|$)/i.test(cmd)) {
    return 'codex'
  }
  if (/(?:^|[\s/\\])grok(?:\.exe|\.cmd)?(?:\s|$)/i.test(cmd)) {
    return 'grok'
  }
  return 'any'
}

/** Resolves the Company Mode employee owning a workspace/worktree or session, if any. */
export function resolveBotForHookGateContext(input: {
  worktreeId?: string | null
  sessionId?: string | null
  bots: readonly Bot[]
  lineage?: Record<string, WorkspaceLineage>
}): Bot | null {
  const { worktreeId, sessionId, bots, lineage } = input
  if (bots.length === 0) {
    return null
  }
  if (sessionId) {
    const bySession = bots.find((bot) => bot.chatSessionId === sessionId)
    if (bySession) {
      return bySession
    }
  }
  if (!worktreeId) {
    return null
  }
  const homes = new Map<string, Bot>()
  for (const bot of bots) {
    if (bot.folderWorkspaceId) {
      homes.set(folderWorkspaceKey(bot.folderWorkspaceId), bot)
    }
  }
  const direct = homes.get(worktreeId) ?? homes.get(folderWorkspaceKey(worktreeId))
  if (direct) {
    return direct
  }
  if (lineage && homes.size > 0) {
    const handed = worktreesUnderHomes(lineage, [...homes.keys()])
    for (const [homeKey, ids] of handed) {
      if (ids.has(worktreeId)) {
        return homes.get(homeKey) ?? null
      }
    }
  }
  return null
}

/** Enrolls a live PTY or bot external CLI pane into `HookGateSessionTokenStore` and returns its PTY env. */
export function enrollPtyHookGateSession(input: {
  server: Pick<AgentHookServer, 'hookGateSessionTokens'> &
    Partial<Pick<AgentHookServer, 'resolvePaneAuthorityOwner'>>
  paneKey: string
  sessionId: string
  launchAgent?: string
  launchCommand?: string
  worktreeId?: string | null
  store?: HookGateBotStore | null
  runtime?: HookGateRuntimeLookup | null
  readOnly?: boolean
  governed?: boolean
}): { binding: HookGateSessionBinding; env: Record<string, string> } {
  const bots = input.runtime?.bots?.list() ?? input.store?.getBots?.() ?? []
  const lineage = input.store?.getAllWorkspaceLineage?.()
  const bot = resolveBotForHookGateContext({
    worktreeId: input.worktreeId,
    sessionId: input.sessionId,
    bots,
    lineage
  })
  const lookReadOnly = Boolean(
    input.runtime?.lookAround?.botOfLook(input.sessionId) ||
      input.runtime?.lookAround?.botOfTidyUp(input.sessionId)
  )
  const readOnly = input.readOnly === true || lookReadOnly
  const governed = input.governed === true || bot !== null || readOnly
  const ownerPaneKey = input.server.resolvePaneAuthorityOwner?.(input.paneKey) ?? input.paneKey
  const binding = input.server.hookGateSessionTokens.issue({
    paneKey: ownerPaneKey,
    sessionId: input.sessionId,
    // Ordinary interactive terminals may switch CLI tools in the same PTY; governed employees stay bound.
    agent: governed ? resolveExternalCliGateAgent(input.launchAgent, input.launchCommand) : 'any',
    governed,
    readOnly,
    failPolicy: governed || readOnly ? 'fail-closed' : 'fail-open',
    ...(bot ? { botId: bot.id, botName: bot.name } : {})
  })
  return { binding, env: buildHookGatePtyEnv(binding) }
}

/** Builds Pelago's live Company Mode governance evaluator for external CLI PreToolUse requests. */
export function createPelagoExternalCliGatePolicyEvaluator(deps: {
  listBots: () => readonly Bot[]
  getAllWorkspaceLineage?: () => Record<string, WorkspaceLineage>
  readGovernancePolicy?: () => Promise<'approval' | 'balanced' | 'autonomous'>
}): ExternalCliGatePolicyEvaluator {
  const readPolicy =
    deps.readGovernancePolicy ??
    (async () => (await readZtcSharedDefaults()).governancePolicy)
  return async (request: ExternalCliGateApprovalRequest): Promise<ExternalCliGatePolicyDecision> => {
    const bots = deps.listBots()
    const matchedBot =
      (request.binding?.botId ? bots.find((b) => b.id === request.binding?.botId) : undefined) ??
      resolveBotForHookGateContext({
        worktreeId: request.worktreeId,
        sessionId: request.sessionId,
        bots,
        lineage: deps.getAllWorkspaceLineage?.()
      })
    const isCompanyEmployee = request.binding?.governed === true || matchedBot !== null
    if (!isCompanyEmployee) {
      if (request.failPolicy === 'fail-closed' && !isReadOnlyAllowedExternalTool(request.toolName)) {
        return { action: 'ask', danger: true }
      }
      return { action: 'allow' }
    }
    if (matchedBot?.paused) {
      return {
        action: 'deny',
        reason: `Employee "${matchedBot.name}" is paused and cannot run external CLI tools.`
      }
    }
    if (isReadOnlyAllowedExternalTool(request.toolName)) {
      return { action: 'allow' }
    }
    let policy: 'approval' | 'balanced' | 'autonomous' = 'approval'
    try {
      policy = await readPolicy()
    } catch {
      return { action: 'ask', danger: true }
    }
    if (policy === 'autonomous') {
      return { action: 'allow' }
    }
    if (policy === 'balanced') {
      const isShell = HIGH_RISK_AUTONOMOUS_SHELL_TOOL_RE.test(request.toolName.trim())
      const cmd = request.command ?? ''
      if (isShell && HIGH_RISK_AUTONOMOUS_CMD_RE.test(cmd)) {
        return { action: 'ask', danger: true }
      }
      return { action: 'allow' }
    }
    // Mode C ('approval') requires owner approval for all mutating external CLI tools.
    return { action: 'ask', danger: true }
  }
}

/** Wires Company Mode policy evaluation and live desktop org-change notifications to `AgentHookServer`. */
export function wireExternalCliGateToRuntime(input: {
  server: Pick<AgentHookServer, 'externalPreToolUseGate'>
  listBots: () => readonly Bot[]
  getAllWorkspaceLineage?: () => Record<string, WorkspaceLineage>
  readGovernancePolicy?: () => Promise<'approval' | 'balanced' | 'autonomous'>
  notifyOrgChanged: () => void
}): () => void {
  const evaluator = createPelagoExternalCliGatePolicyEvaluator({
    listBots: input.listBots,
    getAllWorkspaceLineage: input.getAllWorkspaceLineage,
    readGovernancePolicy: input.readGovernancePolicy
  })
  input.server.externalPreToolUseGate.setPolicyEvaluator(evaluator)
  const unsubscribe = input.server.externalPreToolUseGate.subscribe(() => {
    input.notifyOrgChanged()
  })
  return () => {
    unsubscribe()
    input.server.externalPreToolUseGate.setPolicyEvaluator(null)
  }
}
