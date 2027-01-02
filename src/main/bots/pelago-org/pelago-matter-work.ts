// What a matter has open besides its tasks: workflow runs it started, sheets, requests to colleagues and reminders.
import { parseOrcaSessionAddress } from '../../../shared/agent-session/identity/orca-session-address'
import type { MatterStopItem } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runStopResult } from '../pelago-pipelines/pelago-pipeline-stop-results'
import { stopTaskChat, isSharedEmployeeChat } from './pelago-matter-chat-stop'
import { listPipelineRunIdsForOriginSession } from './pelago-matter-request-grants'
import type { MatterWork, MatterWorkQuery } from './pelago-matter-stop-types'
import { expandSessionLineageIds, sessionAddresses } from './pelago-session-open-work'

const ACTIVE_RUN_STATES = ['submitted', 'working', 'input-required'] as const

const clip = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 120)

async function workflowRuns(runtime: OrcaRuntimeService, query: MatterWorkQuery): Promise<MatterWork[]> {
  const chats = new Set(query.chats.flatMap(expandSessionLineageIds))
  const known = new Set(query.chats.flatMap(listPipelineRunIdsForOriginSession))
  const active = await Promise.all(
    ACTIVE_RUN_STATES.map((status) => runtime.pelagoPipelines.listRuns({ status, limit: 200 }))
  )
  return active
    .flat()
    .filter((run) => known.has(run.runId) || chats.has(run.cursor.originSessionId ?? ''))
    .map((run) => ({
      item: {
        kind: 'workflow' as const,
        id: run.runId,
        title: clip(run.pipelineName),
        ...(query.nameOf(run.initiatedByBotId) ? { who: query.nameOf(run.initiatedByBotId)! } : {})
      },
      stop: async () => {
        const after = await runtime.pelagoPipelines.engine.cancelRun(run.runId, query.reason)
        return (
          after !== null &&
          !(ACTIVE_RUN_STATES as readonly string[]).includes(after.status) &&
          (runStopResult(run.runId)?.stillRunning.length ?? 0) === 0
        )
      }
    }))
}

async function sheets(runtime: OrcaRuntimeService, query: MatterWorkQuery): Promise<MatterWork[]> {
  const open = await runtime.pelagoOrg.store().listMatterSheets(query.delegationIds, query.chats)
  return open.map((sheet) => ({
    item: { kind: 'sheet' as const, id: sheet.proposalId, title: clip(sheet.summary), who: sheet.actorBotName },
    stop: async () => {
      // The call that waited may have closed its own sheet already.
      await runtime.pelagoOrg.decideProposal(sheet.proposalId, 'rejected', query.reason)
      return (await runtime.pelagoOrg.getProposal(sheet.proposalId))?.status !== 'pending'
    }
  }))
}

async function colleagueRequests(
  runtime: OrcaRuntimeService,
  query: MatterWorkQuery
): Promise<MatterWork[]> {
  const db = runtime.getExistingOrchestrationDb?.()
  const from = sessionAddresses(query.chats.flatMap(expandSessionLineageIds))
  return (db?.listOpenBotRequestsFrom(from) ?? []).map(({ request, message }) => ({
    item: {
      kind: 'request' as const,
      id: message.id,
      title: clip(message.subject || message.body),
      ...(query.nameOf(request.to_bot_id) ? { who: query.nameOf(request.to_bot_id)! } : {})
    },
    stop: async () => {
      const chat = parseOrcaSessionAddress(message.to_handle)
      const isTaken = message.read === 1
      if (db!.recordBotRequestOutcome(message.id, 'dropped') && !isTaken) {
        db!.markAsRead([message.id], { kind: 'dropped', why: 'withdrawn' })
      }
      if (!isTaken || !chat) {
        return true
      }
      if (isSharedEmployeeChat(runtime, chat)) {
        // In a colleague's main chat other work goes on, so it is never ended there; the owner hears that it still works.
        return getStructuredAgentSessionHost()?.publishedWork(chat)?.working !== true
      }
      const others = db!.botRequestsToChat(sessionAddresses(expandSessionLineageIds(chat)))
      // A chat opened for this request alone ends with it.
      return others?.over === true ? (await stopTaskChat(runtime, chat)) !== 'running' : true
    }
  }))
}

async function reminders(runtime: OrcaRuntimeService, query: MatterWorkQuery): Promise<MatterWork[]> {
  const chats = new Set(query.chats.flatMap(expandSessionLineageIds))
  return runtime
    .listAutomations()
    .filter((automation) => chats.has(automation.bot?.chat?.sessionId ?? '') && automation.enabled)
    .map((automation) => ({
      item: {
        kind: 'reminder' as const,
        id: automation.id,
        title: clip(automation.name),
        ...(query.nameOf(automation.bot?.botId) ? { who: query.nameOf(automation.bot?.botId)! } : {})
      },
      stop: async () => {
        // A single reminder has no use without its task; a repeating one is switched off and can be switched on again.
        await (automation.once
          ? runtime.deleteAutomation(automation.id)
          : runtime.updateAutomation(automation.id, { enabled: false }))
        return true
      }
    }))
}

const KINDS: readonly [MatterStopItem['kind'], typeof sheets][] = [
  ['workflow', workflowRuns],
  ['sheet', sheets],
  ['request', colleagueRequests],
  ['reminder', reminders]
]

export async function listMatterWork(
  runtime: OrcaRuntimeService,
  query: MatterWorkQuery
): Promise<{ work: MatterWork[]; unread: MatterStopItem[] }> {
  const work: MatterWork[] = []
  const unread: MatterStopItem[] = []
  for (const [kind, list] of KINDS) {
    if (kind === 'reminder' && query.keepsReminders) {
      continue
    }
    try {
      work.push(...(await list(runtime, query)))
    } catch (error) {
      console.warn(`[pelago-org] could not read what a stopped task has open (${kind}):`, error)
      unread.push({ kind, id: '', title: '' })
    }
  }
  return { work, unread }
}
