// Native `company_tool_add`, `company_overview`, and `company_checkup` calls, handed to the host.
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import { conversationActsForOwner } from '../bots/bot-conversation-owner'
import { botOfSession } from '../bots/bot-session-tabs'
import { botTurnFor } from '../bots/bot-turn-for'
import { getPelagoRestartCheckReport } from '../bots/pelago-restart-check/pelago-restart-check-host-api'
import { formatRestartCheckupToolReport } from '../bots/pelago-restart-check/pelago-restart-check-tool-format'
import type { CompanyToolAsker } from '../bots/pelago-company-tools/pelago-company-tool-ask'
import { collectCompanyOverview } from '../bots/pelago-org/pelago-company-overview'
import { resolveHostDigestLocale } from '../bots/pelago-org/pelago-operating-digest-labels'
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
  name: 'company_tool_add' | 'company_overview' | 'company_checkup',
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  ctx: Pick<CompanyToolAsker, 'signal' | 'onNotice'> & { services?: PelagoDirectCollabServices }
): Promise<Record<string, unknown>> {
  if (name === 'company_overview') {
    return getCompanyOverviewFor(caller, ctx)
  }
  if (name === 'company_checkup') {
    return getCompanyCheckupFor(caller, args, ctx)
  }
  return addCompanyToolFor(caller, args, ctx)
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

export async function getCompanyCheckupFor(
  caller: PelagoDirectCollabCaller,
  args: Record<string, unknown>,
  ctx: { services?: PelagoDirectCollabServices }
): Promise<Record<string, unknown>> {
  if (!ctx.services?.getCompanyCheckup) {
    throw new Error('Company pre-work check-up is unavailable in this session.')
  }
  return ctx.services.getCompanyCheckup(caller, args.refresh === true ? { refresh: true } : {})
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

/** Host-authoritative pre-work check-up bridge (strictly Chief of Staff only, read-only, zero approvals). */
export async function getCollabCompanyCheckup(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  input?: { refresh?: boolean }
): Promise<Record<string, unknown>> {
  runtime.bots.assertEnabled()
  if (runtime.lookAround.botOfTidyUp(caller.sessionId) !== null) {
    throw new Error('Company pre-work check-up is disabled in tidy-up runs.')
  }
  const bot = runtime.bots.list().find((entry) => entry.id === caller.initialBotId) ?? null
  if (!bot) {
    throw new Error('Active company employee no longer exists.')
  }
  if (bot.paused) {
    throw new Error('Paused company employees cannot run company pre-work check-up.')
  }
  if (normalizeBotOrg(bot).role !== 'chief') {
    throw new Error('Only the Chief of Staff can read or run the company pre-work check-up.')
  }
  const lookBotId = runtime.lookAround.botOfLook(caller.sessionId)
  const sessionBot =
    botOfSession(runtime.bots, caller.sessionId) ??
    (lookBotId ? (runtime.bots.list().find((entry) => entry.id === lookBotId) ?? null) : null)
  if (!sessionBot || sessionBot.id !== bot.id) {
    throw new Error('Company pre-work check-up can only run from an active employee session.')
  }
  if (lookBotId === null) {
    const turnFor = await botTurnFor(runtime, caller.sessionId, {
      verifiedSessionId: caller.sessionId
    })
    if (turnFor !== 'owner' || !conversationActsForOwner(runtime, caller.sessionId)) {
      throw new Error(
        'Company pre-work check-up requires verified owner turn provenance (blocked for external triggers).'
      )
    }
  }
  const report = await getPelagoRestartCheckReport(runtime, {
    refresh: input?.refresh === true,
    runIfMissing: true
  })
  return { text: formatRestartCheckupToolReport(report, resolveHostDigestLocale(runtime)) }
}
