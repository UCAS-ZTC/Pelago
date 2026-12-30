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
import { PELAGO_DIRECT_APPROVAL_REQUEST_TOOL } from './pelago-direct-collab-tool-defs-approval'
import { PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS } from './pelago-direct-collab-tool-defs-dev'
import { PELAGO_DIRECT_MODEL_SUBRUN_TOOLS } from './pelago-direct-collab-tool-defs-model'
import {
  optBoundedStr,
  optEnum,
  optStrArray,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import {
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS,
  parseDirectAutomationCreateArgs,
  parseDirectAutomationEditArgs
} from './pelago-direct-collab-tool-defs-automation-manage'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'

export const PELAGO_DIRECT_AUTOMATION_TOOL_NAMES = [
  'run_result',
  ...PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES
] as const
export type PelagoDirectAutomationToolName = (typeof PELAGO_DIRECT_AUTOMATION_TOOL_NAMES)[number]

export type RecordCollabAutomationRunResultInput = {
  result: AutomationRunResultInput
  summary: string
  needs?: string
  deliverables?: string[]
  runId?: string
}

const PELAGO_DIRECT_RUN_RESULT_TOOL: ModelFabricIrTool = {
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

export const PELAGO_DIRECT_AUTOMATION_TOOLS: readonly ModelFabricIrTool[] = [
  PELAGO_DIRECT_RUN_RESULT_TOOL,
  ...PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS
]

const AUTOMATION_TOOL_NAME_SET = new Set<string>(PELAGO_DIRECT_AUTOMATION_TOOL_NAMES)

export function isPelagoDirectAutomationToolName(
  name: string
): name is PelagoDirectAutomationToolName {
  return AUTOMATION_TOOL_NAME_SET.has(name)
}

export async function executeDirectAutomationCollabTool(
  name: PelagoDirectAutomationToolName,
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  if (name === 'automation_create') {
    if (!services.createAutomation) {
      throw new Error('Scheduled task creation is unavailable in this session.')
    }
    return services.createAutomation(caller, parseDirectAutomationCreateArgs(args))
  }
  if (name === 'automation_edit') {
    if (!services.editAutomation) {
      throw new Error('Scheduled task editing is unavailable in this session.')
    }
    return services.editAutomation(caller, parseDirectAutomationEditArgs(args))
  }
  if (name === 'automation_trial_accept') {
    if (!services.acceptAutomationTrial) {
      throw new Error('Scheduled task trial activation is unavailable in this session.')
    }
    return services.acceptAutomationTrial(caller, { id: reqBoundedStr(args, 'id', 120) })
  }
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
    !input.bot ||
    input.bot.paused ||
    input.readOnlyMode !== null
  ) {
    return []
  }
  // External-trigger automation runs still need ONLY `run_result` to report their own outcome.
  if (!input.actsForOwner) {
    return input.isAutomationRunSession === true ? [PELAGO_DIRECT_RUN_RESULT_TOOL] : []
  }
  const readOnlyOnly = input.interactionMode === 'plan' || input.interactionMode === 'ask'
  if (!input.isBotHomeSession) {
    if (!input.hasBoundPersona) {
      return []
    }
    return [
      ...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
      ...PELAGO_DIRECT_A2A_TOOLS,
      PELAGO_DIRECT_APPROVAL_REQUEST_TOOL,
      ...PELAGO_DIRECT_MODEL_SUBRUN_TOOLS
    ].filter((tool) => (readOnlyOnly ? READ_ONLY_COLLAB_TOOLS.has(tool.name) : true))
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
    if (name === 'automation_emergency_stop') {
      return auth.role === 'chief'
    }
    if (MANAGER_ONLY_COLLAB_TOOLS.has(name) && !canManageSubs) {
      return false
    }
    return name !== 'im_send_file' || input.hasChatApp !== false
  })
}
