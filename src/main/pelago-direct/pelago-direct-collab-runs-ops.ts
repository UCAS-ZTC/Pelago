// Host service implementations for native `run_history` and `automation_emergency_stop` tools
// (shared by Pelago Direct, Antigravity CLI, and Codex CLI through one execution function).
import type { Bot } from '../../shared/bot-types'
import {
  collectEmergencyStopHeldWork,
  getRuntimeEmergencyStopStatus,
  redactEmergencyStopStatusForCaller
} from '../automations/emergency-stop/automation-emergency-stop-gate'
import {
  executeAutomationEmergencyStop,
  formatNeedsHeldChoiceMessage
} from '../automations/emergency-stop/automation-emergency-stop-service'
import { formatUnifiedRunsText } from '../automations/unified-runs/unified-run-history-helpers'
import { queryUnifiedRunHistory } from '../automations/unified-runs/unified-run-history-service'
import { botOfSession } from '../bots/bot-session-tabs'
import { botTurnFor } from '../bots/bot-turn-for'
import { evaluatePelagoGovernanceAccess } from '../bots/pelago-org/pelago-governance-gate'
import {
  isLookAroundOrTidyUpSession,
  resolveGovernanceTurnContext
} from '../bots/pelago-org/pelago-governance-turn-context'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type {
  GetCollabRunHistoryInput,
  SetCollabEmergencyStopInput
} from './pelago-direct-collab-tool-defs-runs'
import type { PelagoDirectCollabCaller } from './pelago-direct-collab-types'

async function resolveActiveCallerBot(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  allowLookAround: boolean
): Promise<Bot> {
  runtime.bots.assertEnabled()
  if (runtime.lookAround.botOfTidyUp(caller.sessionId) !== null) {
    throw new Error('This tool is disabled during background tidy-up runs.')
  }
  const isLookAround = runtime.lookAround.botOfLook(caller.sessionId) !== null
  if (isLookAround && !allowLookAround) {
    throw new Error('Look-around sessions are read-only and cannot change global automation state.')
  }
  const bot = runtime.bots.list().find((entry) => entry.id === caller.initialBotId) ?? null
  if (!bot) {
    throw new Error('Active company employee no longer exists.')
  }
  if (bot.paused) {
    throw new Error('Paused company employees cannot use this tool.')
  }
  const sessionBot = botOfSession(runtime.bots, caller.sessionId)
  if (!sessionBot || sessionBot.id !== bot.id) {
    throw new Error('This tool can only run from the employee home session.')
  }
  if (!isLookAround) {
    const turnFor = await botTurnFor(runtime, caller.sessionId, {
      verifiedSessionId: caller.sessionId
    })
    if (turnFor !== 'owner') {
      throw new Error(
        'This action requires verified owner turn provenance (blocked for external triggers).'
      )
    }
  }
  return bot
}

export async function getCollabRunHistory(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  input: GetCollabRunHistoryInput
): Promise<Record<string, unknown>> {
  const bot = await resolveActiveCallerBot(runtime, caller, true)
  const page = await queryUnifiedRunHistory(runtime, bot, {
    kinds: input.kinds,
    botId: input.botId,
    outcomes: input.outcomes,
    timeRange: input.timeRange,
    query: input.query,
    limit: input.limit ?? 25,
    cursor: input.cursor
  })
  return {
    text: page.formattedText ?? formatUnifiedRunsText(page),
    ...page
  }
}

export async function setCollabEmergencyStop(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  input: SetCollabEmergencyStopInput
): Promise<Record<string, unknown>> {
  const isReadOnlyStatus = input.action === 'status'
  const bot = await resolveActiveCallerBot(runtime, caller, isReadOnlyStatus)
  if (isReadOnlyStatus) {
    const rawStatus = await getRuntimeEmergencyStopStatus(runtime)
    const status = redactEmergencyStopStatusForCaller(rawStatus, bot)
    const canSeeHeld = bot.org?.role === 'chief'
    const stateLine = status.unreadable
      ? `Automatic runs: STOPPED (could not read stop status: ${status.unreadableReason ?? 'unknown error'}).`
      : status.stopped
        ? `Automatic runs: STOPPED since ${status.stoppedAt ? new Date(status.stoppedAt).toISOString() : 'unknown time'}${canSeeHeld ? ` (${status.heldCount} held events/reminders)` : ''}.`
        : canSeeHeld && status.heldCount > 0
          ? `Automatic runs: ACTIVE (${status.heldCount} held events/reminders remaining).`
          : 'Automatic runs: ACTIVE.'
    return { text: stateLine, status }
  }

  if (isLookAroundOrTidyUpSession(runtime, caller.sessionId)) {
    throw new Error('Look-around sessions are read-only and cannot change global automation state.')
  }

  const defaults = await readZtcSharedDefaults()
  const rawDelegation = await runtime.pelagoOrg.findActiveDelegationForSession(caller.sessionId)
  const activeDelegation =
    rawDelegation && rawDelegation.assigneeBotId === bot.id ? rawDelegation : null
  const departments = await runtime.pelagoOrg.listDepartments()
  const turnContext = resolveGovernanceTurnContext(runtime, caller.sessionId, activeDelegation)
  const stopped = input.action === 'stop'
  const govAction = stopped ? 'automation.emergency_stop' : 'automation.emergency_resume'

  const decision = evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot: bot,
    turnActsForOwner: true,
    ownerIsAsking: turnContext.ownerIsAsking,
    turnReadExternalContent: turnContext.turnReadExternalContent,
    bots: runtime.bots.list(),
    departments,
    policy: defaults.governancePolicy,
    activeDelegation,
    request: { action: govAction }
  })

  if (decision.verdict === 'deny') {
    throw new Error(decision.message)
  }

  if (decision.verdict === 'propose') {
    const held = !stopped ? await collectEmergencyStopHeldWork(runtime) : null
    if (held && held.heldCount > 0 && !input.resumeHeldMode) {
      const status = await getRuntimeEmergencyStopStatus(runtime)
      const message = formatNeedsHeldChoiceMessage(held)
      return {
        ok: false,
        needsHeldChoice: true,
        state: status,
        message,
        text: message
      }
    }
    const heldCount = held?.heldCount ?? 0
    const summary = stopped
      ? 'Stop all automatic runs'
      : heldCount > 0
        ? input.resumeHeldMode === 'sequential'
          ? `Resume automatic runs and catch up ${heldCount} held items one by one`
          : `Resume automatic runs and skip ${heldCount} held items`
        : 'Resume all automatic runs'
    const proposal = await runtime.pelagoOrg.createProposal({
      actorBotId: decision.actorBot.id,
      actorBotName: decision.actorBot.name,
      authorizedByBotId: decision.authorizedByBotId,
      delegationId: decision.delegationId,
      action: govAction,
      targetId: 'global',
      summary,
      reason: input.reason ?? null,
      payloadJson: JSON.stringify({
        stopped,
        stopRunning: input.stopRunning !== false,
        ...(input.resumeHeldMode ? { resumeHeldMode: input.resumeHeldMode } : {}),
        ...(held
          ? {
              heldCount: held.heldCount,
              heldEventsCount: held.heldEventsCount,
              heldOnceCount: held.heldOnceCount
            }
          : {}),
        ...(input.reason ? { reason: input.reason } : {})
      })
    })
    const status = await getRuntimeEmergencyStopStatus(runtime)
    return {
      ok: true,
      proposalCreated: true,
      proposalId: proposal.proposalId,
      state: status,
      text: `Approval requested from the owner (${proposal.proposalId}) to ${stopped ? 'stop' : 'resume'} all automatic runs.`
    }
  }

  if (!decision.actorBot) {
    throw new Error('Only the owner or Chief of Staff can change the global emergency stop.')
  }
  const result = await executeAutomationEmergencyStop(
    runtime,
    {
      actorKind: 'bot',
      actorBotId: decision.actorBot.id,
      actorName: decision.actorBot.name,
      authorizedByBotId: decision.authorizedByBotId,
      delegationId: decision.delegationId
    },
    {
      stopped,
      stopRunning: input.stopRunning,
      resumeHeldMode: input.resumeHeldMode,
      reason: input.reason
    }
  )
  if (!result.ok) {
    return { ...result, text: result.message }
  }
  const text = stopped
    ? `All automatic runs are now stopped.${result.stillRunning ? ` STILL RUNNING: ${result.stillRunning.map(({ title, who }) => `"${title}"${who ? ` (${who})` : ''}`).join('; ')}.` : ''}`
    : `All automatic runs have resumed.${result.resumeSummary && result.resumeSummary.heldCount > 0 ? ` Held items (${result.resumeSummary.heldCount}): ${result.resumeSummary.mode === 'sequential' ? 'catching up one by one' : 'skipped'}.` : ''}`
  return { ...result, text }
}
