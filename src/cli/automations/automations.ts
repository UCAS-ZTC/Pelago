import type { Automation, AutomationCreateInput, AutomationUpdateInput } from '../../shared/automations/automation-definition'
import type { WorkspaceRunContext } from '../../shared/work-items/task-source-context'
import type { AutomationDestination } from '../../shared/automations/ownership/automation-owner-precondition'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  formatAutomationList,
  formatAutomationShow,
  printAutomationResult,
  type AutomationListPayload,
  type AutomationShowPayload
} from './automation-format'
import { printResult } from '../output/command-result-output'
import {
  getOptionalNonNegativeIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { resolveAutomationDestination, routeAutomationCreate } from './automation-destination'
import { RuntimeClientError } from '../runtime/connection/types'
import { resolveCurrentWorktreeSelector } from '../workspace-selection/workspace-selector'
import { getExplicitTarget } from './automation-target-flags'
import {
  getBaseBranchFlag,
  getEnabledFlag,
  getOptionalPromptFlag,
  getOptionalProviderFlag,
  getPromptFlag,
  getProviderFlag,
  getReuseSessionFlag,
  getScheduleFlag,
  getSourceContextFlag,
  getTrialFlag,
  getWorkspaceModeFlag
} from './automation-handler-flags'
import { getExtraAgentArgsFlag } from './automation-extra-agent-args-flag'
import { getPrecheckFlag, readPrecheckFlags, resolvePrecheck } from './automation-precheck-flag'
import { assertAutomationFieldsSupported } from './automation-host-support'
import { assertAutomationSetupMode, getAutomationSetupFlag } from './automation-setup-flag'
import { getTimezoneFlags } from './automation-timezone-flag'
import { AUTOMATION_RUN_CANCEL_HANDLERS } from './automation-run-cancel-cli'
import {
  createBotAutomation,
  editedBotTarget,
  editNeedsBot,
  getBotAgentSetupEdit,
  getBotTargetEditFlags,
  getBotTargetFlags
} from './automation-bot-create'
import { findBot } from '../bots/bot'
import { writeStdoutLine } from '../output/stdout-line'
import { printSavedAutomation } from '../webhooks/webhooks'
import {
  AUTOMATION_EVENT_TRIGGER_HANDLERS,
  getCreateScheduleFlag,
  getEventTriggersFlag,
  withWontFire
} from './automation-event-triggers-cli'
import { callerChat } from './automation-caller-chat'
import { getOnceFlags } from './automation-once-flag'
import { getAutomationLimitFlags } from './automation-limit-flags'
import {
  AUTOMATION_RUN_HANDLERS,
  resolveAutomationMutationState
} from './automation-run-handlers'
import { watchPrCreateFlags } from './automation-watch-pr'

type AutomationCreateParams = Omit<AutomationCreateInput, 'projectId' | 'timezone'> & {
  destination?: AutomationDestination
  repo?: string
  timezone?: string
  workspace?: string
}

type AutomationUpdateParams = AutomationUpdateInput & {
  repo?: string
  workspace?: string
}

async function resolveDefaultTarget(
  flags: Map<string, string | boolean>,
  cwd: string,
  client: Parameters<CommandHandler>[0]['client']
): Promise<{ repo?: string; workspace?: string; runContext?: WorkspaceRunContext }> {
  const target = await getExplicitTarget(flags, cwd, client)
  if (target.repo || target.workspace || client.isRemote) {
    return target
  }
  try {
    return { workspace: await resolveCurrentWorktreeSelector(cwd, client, 'workspace') }
  } catch (error) {
    if (error instanceof RuntimeClientError && error.code === 'selector_ambiguous') {
      throw error
    }
    return {}
  }
}

export const AUTOMATION_HANDLERS: Record<string, CommandHandler> = {
  ...AUTOMATION_EVENT_TRIGGER_HANDLERS,
  ...AUTOMATION_RUN_CANCEL_HANDLERS,
  'automations list': async ({ flags, client, json }) => {
    const botSelector = getOptionalStringFlag(flags, 'bot')
    const botId = botSelector ? (await findBot(client, botSelector)).id : undefined
    const params = { ...callerChat(), ...(botId ? { botId } : {}) }
    const listed = await client.call<AutomationListPayload>(
      'automation.list',
      ...(Object.keys(params).length > 0 ? [params] : [])
    )
    printAutomationResult(await withWontFire(client, listed), json, formatAutomationList)
  },
  'automations show': async ({ flags, client, json }) => {
    const result = await client.call<AutomationShowPayload>('automation.show', {
      id: getRequiredStringFlag(flags, 'id')
    })
    printAutomationResult(result, json, formatAutomationShow)
  },
  'automations create': async ({ flags, client, cwd, json }) => {
    const setupDecision = getAutomationSetupFlag(flags)
    const on = getEventTriggersFlag(flags)
    const once = getOnceFlags(flags)
    const schedule = getCreateScheduleFlag(flags, on, once)
    const bot = await getBotTargetFlags(flags, client, on, schedule, once)
    if (!bot && flags.has('item')) {
      throw new RuntimeClientError('invalid_argument', "--item goes with --bot: a bot's own item")
    }
    if (bot) {
      const saved = await createBotAutomation(client, flags, bot, schedule, on, once)
      if (saved.result.pendingApproval && saved.result.proposal) {
        printResult(saved, json, (value) => `Owner approval required (${value.proposal?.proposalId}): ${value.proposal?.summary}`)
        return
      }
      printSavedAutomation(saved as { result: { automation: Automation }; ok: true; meta?: unknown } as never, json, on)
      if (!json) {
        if (saved.result.trialRun) {
          writeStdoutLine(`Trial run started: ${saved.result.trialRun.id} (paused until accepted via \`pelago automations trial-accept ${saved.result.automation?.id}\`).`)
        }
        if (saved.result.mergeSuggestion) {
          writeStdoutLine(`Tip: ${saved.result.mergeSuggestion.message}`)
        }
      }
      return
    }
    const target = await resolveDefaultTarget(flags, cwd, client)
    const sourceContext = getSourceContextFlag(flags)
    const workspaceMode =
      getWorkspaceModeFlag(flags) ?? (target.workspace ? 'existing' : 'new_per_run')
    assertAutomationSetupMode(setupDecision, workspaceMode, flags)
    const { reason, ...limitFields } = getAutomationLimitFlags(flags, { allowClear: false })
    const trial = getTrialFlag(flags)
    // Built before the destination read so a contradictory flag still fails without a runtime call.
    const create = {
      name: getRequiredStringFlag(flags, 'name'),
      prompt: getPromptFlag(flags),
      precheck: getPrecheckFlag(flags),
      agentId: getProviderFlag(flags),
      extraAgentArgs: getExtraAgentArgsFlag(flags),
      ...(setupDecision !== undefined ? { setupDecision } : {}),
      ...(target.runContext ? { runContext: target.runContext } : {}),
      ...(sourceContext !== undefined ? { sourceContext } : {}),
      repo: target.repo,
      workspace: target.workspace,
      workspaceMode,
      baseBranch: getBaseBranchFlag(flags) ?? undefined,
      reuseSession: getReuseSessionFlag(flags),
      ...getTimezoneFlags(flags),
      enabled: getEnabledFlag(flags),
      missedRunGraceMinutes: getOptionalNonNegativeIntegerFlag(flags, 'missed-run-grace-minutes'),
      ...limitFields,
      ...schedule
    } satisfies AutomationCreateParams
    await assertAutomationFieldsSupported(client, create)
    const { writer, params } = await routeAutomationCreate(client, target, create)
    if (writer !== client) {
      await assertAutomationFieldsSupported(writer, create)
    }
    // The caller's chat lives on this client's host, so only a local write names it.
    const result = await writer.call<{
      automation?: Automation
      trialRun?: { id: string }
      mergeSuggestion?: { message: string }
      pendingApproval?: boolean
      proposal?: { proposalId: string; summary: string }
    }>('automation.create', {
      ...params,
      ...(trial ? { trial: true } : {}),
      ...(reason ? { reason } : {}),
      ...(writer === client ? callerChat() : {})
    })
    if (result.result.pendingApproval && result.result.proposal) {
      printResult(result, json, (value) =>
        value.automation
          ? `Saved other changes. Owner approval required for limit change (${value.proposal?.proposalId}): ${value.proposal?.summary}`
          : `Owner approval required (${value.proposal?.proposalId}): ${value.proposal?.summary}`
      )
      return
    }
    printAutomationResult(result as { result: AutomationShowPayload; ok: true; meta?: unknown } as never, json, formatAutomationShow)
    if (!json) {
      if (result.result.trialRun) {
        writeStdoutLine(`Trial run started: ${result.result.trialRun.id} (paused until accepted).`)
      }
      if (result.result.mergeSuggestion) {
        writeStdoutLine(`Tip: ${result.result.mergeSuggestion.message}`)
      }
    }
  },
  // The same create, with the rules and deadline a pull request watch stands for.
  'automations watch-pr': async (context) => {
    const selector = getOptionalStringFlag(context.flags, 'bot')
    if (!selector) {
      throw new RuntimeClientError('invalid_argument', 'watch-pr needs --bot <name>')
    }
    const { githubCiFinished } = await findBot(context.client, selector)
    const flags = watchPrCreateFlags(context.flags, Date.now(), githubCiFinished === true)
    await AUTOMATION_HANDLERS['automations create']({ ...context, flags })
  },
  'automations edit': async ({ flags, client, cwd, json }) => {
    const setupDecision = getAutomationSetupFlag(flags)
    const target = await getExplicitTarget(flags, cwd, client)
    // `--trigger none` on edit leaves only the automation's events to start it.
    const schedule = getScheduleFlag(flags, { allowEventOnly: true })
    const on = getEventTriggersFlag(flags)
    const once = getOnceFlags(flags)
    const botEdits = getBotTargetEditFlags(flags)
    const agentEdit = getBotAgentSetupEdit(flags)
    const sourceContext = getSourceContextFlag(flags)
    const id = getRequiredStringFlag(flags, 'id')
    // Built before the owner read so a contradictory flag still fails without a runtime call.
    const precheckFlags = readPrecheckFlags(flags)
    const { reason, ...limitFields } = getAutomationLimitFlags(flags, { allowClear: true })
    const trial = getTrialFlag(flags)
    const updates = {
      name: getOptionalStringFlag(flags, 'name'),
      prompt: getOptionalPromptFlag(flags),
      agentId: getOptionalProviderFlag(flags),
      extraAgentArgs: getExtraAgentArgsFlag(flags),
      ...(setupDecision !== undefined ? { setupDecision } : {}),
      ...(target.runContext ? { runContext: target.runContext } : {}),
      ...(sourceContext !== undefined ? { sourceContext } : {}),
      repo: target.repo,
      workspace: target.workspace,
      workspaceMode: getWorkspaceModeFlag(flags),
      baseBranch: getBaseBranchFlag(flags),
      reuseSession: getReuseSessionFlag(flags),
      ...getTimezoneFlags(flags),
      enabled: getEnabledFlag(flags),
      missedRunGraceMinutes: getOptionalNonNegativeIntegerFlag(flags, 'missed-run-grace-minutes'),
      ...limitFields,
      ...(on ? { on } : {}),
      ...(once ? { once } : {}),
      ...schedule
    } satisfies AutomationUpdateParams
    await assertAutomationFieldsSupported(client, updates)
    const { owner: expectedOwner, automation: current } = await resolveAutomationMutationState(
      client,
      id
    )
    const precheck = resolvePrecheck(precheckFlags, current.precheck)
    assertAutomationSetupMode(
      setupDecision,
      updates.workspaceMode ?? (target.workspace ? 'existing' : current.workspaceMode)
    )
    // The host takes the whole target, so the saved bot and the unchanged field go with the edit.
    const liveBot =
      current.bot && editNeedsBot(current, agentEdit)
        ? await findBot(client, current.bot.botId)
        : undefined
    const bot = editedBotTarget(current, botEdits, agentEdit, liveBot)
    // Owner fencing covers the source host; moves must fence the destination too.
    const destination = await resolveAutomationDestination(client, target)
    const result = await client.call<{
      automation?: Automation
      trialRun?: { id: string }
      pendingApproval?: boolean
      proposal?: { proposalId: string; summary: string }
    }>('automation.update', {
      id,
      ...(expectedOwner ? { expectedOwner } : {}),
      ...(destination ? { destination } : {}),
      // A setup choice that relies on the current mode must not land after a switch to existing.
      ...(setupDecision && !updates.workspaceMode ? { expectedWorkspaceMode: 'new_per_run' } : {}),
      updates: {
        ...updates,
        ...(precheck !== undefined ? { precheck } : {}),
        ...(bot ? { bot } : {})
      },
      ...(trial ? { trial: true } : {}),
      ...(reason ? { reason } : {}),
      ...callerChat()
    })
    if (result.result.pendingApproval && result.result.proposal) {
      printResult(result, json, (value) =>
        value.automation
          ? `Saved other changes. Owner approval required for limit change (${value.proposal?.proposalId}): ${value.proposal?.summary}`
          : `Owner approval required (${value.proposal?.proposalId}): ${value.proposal?.summary}`
      )
      return
    }
    printSavedAutomation(result as { result: { automation: Automation }; ok: true; meta?: unknown } as never, json, on, current)
    if (!json && result.result.trialRun) {
      writeStdoutLine(`Trial run started: ${result.result.trialRun.id} (live schedule untouched until accepted via \`pelago automations trial-accept ${id}\`).`)
    }
    const pinned = result.result.automation?.bot?.agentSetup
    // Only a setup taken from the bot's current agent is a pin; another agent was asked for.
    if (liveBot && pinned?.agent === liveBot.agent && !json) {
      writeStdoutLine(
        `Pinned to ${liveBot.name}'s current agent (${pinned.agent}): this automation keeps it when ${liveBot.name} switches agents; --agent bot follows ${liveBot.name} again.`
      )
    }
  },
  ...AUTOMATION_RUN_HANDLERS
}
