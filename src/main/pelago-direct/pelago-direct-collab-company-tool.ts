// Native `company_tool_add` and `company_overview` calls, handed to the host.
import { conversationActsForOwner } from '../bots/bot-conversation-owner'
import { botOfSession } from '../bots/bot-session-tabs'
import { botTurnFor } from '../bots/bot-turn-for'
import type { CompanyToolAsker } from '../bots/pelago-company-tools/pelago-company-tool-ask'
import { collectCompanyOverview } from '../bots/pelago-org/pelago-company-overview'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

export async function addCompanyToolFor(
  caller: PelagoDirectCollabCaller,
  args: Record<string, unknown>,
  ctx: Pick<CompanyToolAsker, 'signal' | 'onNotice'> & { services?: PelagoDirectCollabServices }
): Promise<Record<string, unknown>> {
  if (!ctx.services?.addCompanyTool) {
    throw new Error('Tools for the company cannot be added in this session.')
  }
  // Some models leave the frame out and hand in the fields themselves.
  const draft = args.draft ?? (typeof args.kind === 'string' ? args : undefined)
  return ctx.services.addCompanyTool(caller, { draft, signal: ctx.signal, onNotice: ctx.onNotice })
}

export async function executeDirectCompanyCollabTool(
  name: 'company_tool_add' | 'company_overview',
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  ctx: Pick<CompanyToolAsker, 'signal' | 'onNotice'> & { services?: PelagoDirectCollabServices }
): Promise<Record<string, unknown>> {
  return name === 'company_overview'
    ? getCompanyOverviewFor(caller, ctx)
    : addCompanyToolFor(caller, args, ctx)
}

export async function getCompanyOverviewFor(
  caller: PelagoDirectCollabCaller,
  ctx: { services?: PelagoDirectCollabServices }
): Promise<Record<string, unknown>> {
  if (!ctx.services?.getCompanyOverview) {
    throw new Error('Company status overview is unavailable in this session.')
  }
  return ctx.services.getCompanyOverview(caller)
}

/** Host-authoritative company/team overview bridge (owner turns and owner-initiated look-around runs only). */
export async function getCollabCompanyOverview(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller
): Promise<Record<string, unknown>> {
  runtime.bots.assertEnabled()
  if (runtime.lookAround.botOfTidyUp(caller.sessionId) !== null) {
    throw new Error('Company overview is disabled in tidy-up runs.')
  }
  const bot = runtime.bots.list().find((entry) => entry.id === caller.initialBotId) ?? null
  if (!bot) {
    throw new Error('Active company employee no longer exists.')
  }
  if (bot.paused) {
    throw new Error('Paused company employees cannot view company overview.')
  }
  const lookBotId = runtime.lookAround.botOfLook(caller.sessionId)
  const sessionBot =
    botOfSession(runtime.bots, caller.sessionId) ??
    (lookBotId ? (runtime.bots.list().find((entry) => entry.id === lookBotId) ?? null) : null)
  if (!sessionBot || sessionBot.id !== bot.id) {
    throw new Error('Company overview can only run from an active employee session.')
  }
  if (lookBotId === null) {
    const turnFor = await botTurnFor(runtime, caller.sessionId, {
      verifiedSessionId: caller.sessionId
    })
    if (turnFor !== 'owner' || !conversationActsForOwner(runtime, caller.sessionId)) {
      throw new Error(
        'Company overview requires verified owner turn provenance (blocked for external triggers).'
      )
    }
  }
  const overview = await collectCompanyOverview(runtime, {
    callerBotId: bot.id,
    actsForOwner: true
  })
  return { text: overview.text }
}
