// Pelago Direct native automation outcome tool (`run_result`), session selector, and argument executor.
import type { Bot } from '../../shared/bot-types'
import {
  AUTOMATION_RUN_RESULT_INPUTS,
  type AutomationRunResultInput
} from '../../shared/automations/history/automation-run-outcome'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { canBotSeeCompanyOverview } from './pelago-direct-collab-tool-defs-company'
import { PELAGO_DIRECT_A2A_TOOLS } from './pelago-direct-collab-tool-defs-a2a'
import { PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS } from './pelago-direct-collab-tool-defs-dev'
import {
  optBoundedInt,
  optBoundedStr,
  optEnum,
  optStrArray,
  parseOptionalJsonObject,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'

export const PELAGO_DIRECT_AUTOMATION_TOOL_NAMES = ['run_result'] as const
export type PelagoDirectAutomationToolName = (typeof PELAGO_DIRECT_AUTOMATION_TOOL_NAMES)[number]

export type RecordCollabAutomationRunResultInput = {
  result: AutomationRunResultInput
  summary: string
  needs?: string
  deliverables?: string[]
  runId?: string
}

export const PELAGO_DIRECT_AUTOMATION_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'run_result',
    description:
      'Report the outcome of the active scheduled or event-triggered automation run before finishing. Only available during a scheduled/event run.',
    inputSchema: {
      type: 'object',
      properties: {
        result: {
          type: 'string',
          enum: [...AUTOMATION_RUN_RESULT_INPUTS],
          description:
            '`done` when you completed the task, `nothing` when there was nothing to do, or `needs-owner` when the owner must take action before this task should run again today.'
        },
        summary: {
          type: 'string',
          description: 'One concise plain-language sentence stating what happened.'
        },
        needs: {
          type: 'string',
          description:
            'When `result` is `needs-owner`, clearly state what the owner needs to do so the task can continue.'
        },
        deliverables: {
          type: 'array',
          description: 'Optional paths of files created or updated during this run.',
          items: { type: 'string' }
        },
        run_id: {
          type: 'string',
          description: 'Optional active automation run ID; defaults to the current session run.'
        }
      },
      required: ['result', 'summary']
    }
  }
]

export function isPelagoDirectAutomationToolName(
  name: string
): name is PelagoDirectAutomationToolName {
  return name === 'run_result'
}

export async function executeDirectAutomationCollabTool(
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  if (!services.recordAutomationRunResult) {
    throw new Error('Scheduled run result reporting is unavailable in this session.')
  }
  const result = optEnum<AutomationRunResultInput>(args, 'result', AUTOMATION_RUN_RESULT_INPUTS)
  if (!result) {
    throw new Error('Argument "result" must be "done", "nothing", or "needs-owner".')
  }
  return services.recordAutomationRunResult(caller, {
    result,
    summary: reqBoundedStr(args, 'summary', 500),
    needs: optBoundedStr(args, 'needs', 500),
    deliverables: optStrArray(args, 'deliverables'),
    runId: optBoundedStr(args, 'run_id', 80)
  })
}

export async function executeDirectA2aCollabTool(
  name: 'a2a_list_peers' | 'a2a_delegate',
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  ctx: {
    services: PelagoDirectCollabServices
    secrets: readonly string[]
    interactionMode?: string
    pinnedA2aAnchor?: string | null
    signal?: AbortSignal
  }
): Promise<{ result: Record<string, unknown>; untrustedSourceLabel?: string }> {
  if (name === 'a2a_list_peers') {
    if (!ctx.services.listA2aPeers) {
      throw new Error('Cross-team A2A service is unavailable in this session.')
    }
    return ctx.services.listA2aPeers(
      caller,
      {
        refreshPeerId: optBoundedStr(args, 'refresh_peer_id', 120),
        interactionMode: ctx.interactionMode,
        secrets: ctx.secrets
      },
      ctx.signal
    )
  }
  if (!ctx.services.delegateA2a) {
    throw new Error('Cross-team A2A service is unavailable in this session.')
  }
  return ctx.services.delegateA2a(
    caller,
    {
      peerId: reqBoundedStr(args, 'peer_id', 120),
      prompt: reqBoundedStr(args, 'prompt', 16_000),
      skillId: optBoundedStr(args, 'skill_id', 120),
      context: parseOptionalJsonObject(args.context_json, 'context_json'),
      timeoutSeconds: optBoundedInt(args, 'timeout_seconds', 5, 180),
      secrets: ctx.secrets,
      expectedToctouAnchor: ctx.pinnedA2aAnchor
    },
    ctx.signal
  )
}

const READ_ONLY_COLLAB_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.readOnlyCollab === true
)
const MANAGER_ONLY_COLLAB_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.managerOnly === true
)

/** Selects role- and mode-scoped native collaboration tools for a bot-home or workspace-bound persona session. */
export function selectDirectCollabTools(
  allCollabTools: readonly ModelFabricIrTool[],
  input: {
    bot: Bot | null
    isBotHomeSession: boolean
    hasBoundPersona?: boolean
    actsForOwner: boolean
    hasCollabServices: boolean
    policy?: PelagoGovernancePolicy
    readOnlyMode: ReadOnlySessionMode | null
    interactionMode: PelagoDirectInteractionMode
    /** False: no file can go to a chat app, so the tool for it would only fail. */
    hasChatApp?: boolean
    /** Live subordinate check from host org tree (overrides role default for `company_overview`). */
    hasSubordinates?: boolean
    /** True ONLY while an active scheduled/event automation run owns this session (`run_result`). */
    isAutomationRunSession?: boolean
  }
): readonly ModelFabricIrTool[] {
  if (
    !input.hasCollabServices ||
    !input.actsForOwner ||
    !input.bot ||
    input.bot.paused ||
    input.readOnlyMode !== null
  ) {
    return []
  }
  const readOnlyOnly = input.interactionMode === 'plan' || input.interactionMode === 'ask'
  if (!input.isBotHomeSession) {
    if (!input.hasBoundPersona) {
      return []
    }
    return [...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS, ...PELAGO_DIRECT_A2A_TOOLS].filter((tool) =>
      readOnlyOnly ? READ_ONLY_COLLAB_TOOLS.has(tool.name) : true
    )
  }
  const policy = input.policy ?? 'balanced'
  const auth = effectiveBotAuthority(input.bot, policy)
  const canManageSubs = auth.manageSubordinates
  const canSeeOverview = canBotSeeCompanyOverview(
    input.bot,
    auth.role,
    canManageSubs,
    input.hasSubordinates
  )

  return allCollabTools.filter((tool) => {
    const name = tool.name
    if (name === 'run_result' && input.isAutomationRunSession !== true) {
      return false
    }
    if (readOnlyOnly && !READ_ONLY_COLLAB_TOOLS.has(name)) {
      return false
    }
    if (name === 'company_overview') {
      return canSeeOverview
    }
    if (MANAGER_ONLY_COLLAB_TOOLS.has(name) && !canManageSubs) {
      return false
    }
    if (name === 'pipeline_create' && !auth.manageScopedEventRules) {
      return false
    }
    return name !== 'im_send_file' || input.hasChatApp !== false
  })
}
