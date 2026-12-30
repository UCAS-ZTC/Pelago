// Live runtime lifecycle service wiring PelagoPrCiSupervisor into bot deliveries, cancellations, and shutdown.
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { PR_CHECK_FIX_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { resolveTaskRouteForBot } from '../pelago-model-routing/pelago-auto-routing'
import { attachPullRequestStateToDelivery } from '../pelago-org/pelago-code-delivery-summary'
import { enrichPelagoEventActor } from '../pelago-org/pelago-event-hooks'
import { validateGhPrRef } from './pelago-pr-ci-ref-validation'
import { extractPullRequestUrls } from './pelago-pr-ci-state-machine'
import { PelagoPrCiSupervisor, type PelagoPrCiSupervisorOptions } from './pelago-pr-ci-supervisor'
import type { PelagoPrTrackRecord } from './pelago-pr-ci-types'

export type PelagoPrCiDeliveryTrackInput = {
  text?: string
  deliveries?: readonly PelagoCodeDeliverySummary[]
  fallbackRepoPath?: string
  botId?: string
  sessionId?: string
  pollImmediately?: boolean
}

export type PelagoPrCiDeliveryTrackResult = {
  deliveries: PelagoCodeDeliverySummary[]
  trackedRecords: PelagoPrTrackRecord[]
}

function parsePrNumberFromUrl(url: string): number | undefined {
  const match = /\/pull\/(\d+)$/.exec(url)
  if (!match) {
    return undefined
  }
  const num = Number.parseInt(match[1] ?? '', 10)
  return Number.isInteger(num) && num > 0 ? num : undefined
}

export class PelagoPrCiRuntimeService {
  readonly supervisor: PelagoPrCiSupervisor

  constructor(
    private readonly readRuntime: () => OrcaRuntimeService,
    supervisorOptions?: Partial<PelagoPrCiSupervisorOptions>
  ) {
    this.supervisor = new PelagoPrCiSupervisor({
      isEmergencyStopped: () => isRuntimeEmergencyStopped(this.readRuntime()),
      resolveBot: (botId) => this.readRuntime().bots.list().find((b) => b.id === botId) ?? null,
      listAllBots: () => this.readRuntime().bots.list(),
      listDepartments: () => this.readRuntime().pelagoOrg.listDepartments(),
      isFixRunning: (record) => {
        const host = getStructuredAgentSessionHost()
        if (!host) {
          return false
        }
        if (record.sessionId && host.readStatusSummary(record.sessionId)?.status === 'working') {
          return true
        }
        const bot = record.botId
          ? this.readRuntime().bots.list().find((b) => b.id === record.botId)
          : undefined
        return Boolean(
          bot?.chatSessionId &&
            bot.chatSessionId !== record.sessionId &&
            host.readStatusSummary(bot.chatSessionId)?.status === 'working'
        )
      },
      dispatchCiFix: async ({ record, prompt }) => {
        const runtime = this.readRuntime()
        const bot = record.botId ? runtime.bots.list().find((b) => b.id === record.botId) : undefined
        if (!bot) {
          throw new Error(`PR auto-CI-fix target bot not found (${record.botId ?? 'none'}).`)
        }
        if (bot.paused) {
          throw new Error(`PR auto-CI-fix target bot "${bot.name}" is paused.`)
        }
        const route = await resolveTaskRouteForBot(runtime, bot, {
          role: 'main',
          taskKind: 'delegation_code',
          actsForOwner: true,
          requiresTools: true
        }).catch(() => null)
        const turnRoute = route?.applied
          ? {
              executionOptions: route.turnModelId ? { model: route.turnModelId } : undefined,
              routingHint: route.routingHint
            }
          : undefined
        const chats = runtimeBotChats(runtime)
        const runFields = { memorySource: PR_CHECK_FIX_SOURCE }
        if (record.sessionId && !botGroupRoomOfSession(runtime, record.sessionId)) {
          try {
            const delivered = await chats.sendToSession(
              bot.id,
              record.sessionId,
              prompt,
              runFields,
              undefined,
              turnRoute
            )
            if (
              delivered.outcome.kind === 'queued' ||
              (delivered.outcome.kind === 'sent' &&
                delivered.outcome.submission?.dispatchState !== 'rejected')
            ) {
              return
            }
          } catch {
            // Fall through to Home Chat if the subordinate session is closed.
          }
        }
        await chats.sendToChat(bot.id, prompt, undefined, runFields, turnRoute)
      },
      onStateChange: async ({ record, previousState, nextState }) => {
        const runtime = this.readRuntime()
        await runtime.ztcEvents?.engine
          .emit(
            enrichPelagoEventActor(runtime, {
              type: 'pr_ci.state_changed',
              source: record.botId ? `bot:${record.botId}` : 'pelago:pr-ci',
              subject: record.id,
              ...(record.botId ? { actorBotId: record.botId } : {}),
              payload: {
                prUrl: record.prUrl,
                prNumber: record.prNumber,
                previousState,
                nextState,
                fixAttempts: record.fixAttempts
              },
              result: { state: nextState }
            })
          )
          .catch(() => undefined)
        runtime.notifyBotsChanged?.({ kinds: ['org'] })
      },
      notifyFounder: async (event) => {
        const runtime = this.readRuntime()
        await runtime.ztcEvents?.engine
          .emit(
            enrichPelagoEventActor(runtime, {
              type: 'pr_ci.escalated',
              source: event.record.botId ? `bot:${event.record.botId}` : 'pelago:pr-ci',
              subject: event.record.id,
              ...(event.record.botId ? { actorBotId: event.record.botId } : {}),
              payload: {
                prUrl: event.record.prUrl,
                prNumber: event.record.prNumber,
                reason: event.reason,
                message: event.message,
                fixAttempts: event.record.fixAttempts
              },
              result: { ok: false, escalated: true, reason: event.reason }
            })
          )
          .catch(() => undefined)
        runtime.notifyBotsChanged?.({ kinds: ['org'] })
      },
      ...supervisorOptions
    })
  }

  private async resolveRepoPathForDelivery(
    delivery: PelagoCodeDeliverySummary,
    fallbackRepoPath?: string
  ): Promise<string | null> {
    if (delivery.worktreePath?.trim()) {
      return delivery.worktreePath.trim()
    }
    if (delivery.worktreeId?.trim()) {
      const wt = await this.readRuntime()
        .showManagedWorktree?.(`id:${delivery.worktreeId.trim()}`)
        .catch(() => null)
      if (wt?.path?.trim()) {
        return wt.path.trim()
      }
    }
    return fallbackRepoPath?.trim() || null
  }

  /** Extracts PR URLs from delivery output, starts supervisor tracking, and attaches PR state to code deliveries. */
  async trackDeliveryPullRequests(
    input: PelagoPrCiDeliveryTrackInput
  ): Promise<PelagoPrCiDeliveryTrackResult> {
    const deliveries = [...(input.deliveries ?? [])]
    if (this.supervisor.isDisposed()) {
      return { deliveries, trackedRecords: [] }
    }
    const extracted = input.text ? extractPullRequestUrls(input.text) : []
    const validUrls = extracted.filter((url) => validateGhPrRef(url) !== null)
    const trackedRecords: PelagoPrTrackRecord[] = []
    const trackedUrlSet = new Set<string>()
    const enrichedDeliveries: PelagoCodeDeliverySummary[] = []

    for (let idx = 0; idx < deliveries.length; idx += 1) {
      const delivery = deliveries[idx]!
      const candidateUrl =
        delivery.pullRequest?.url && validateGhPrRef(delivery.pullRequest.url)
          ? delivery.pullRequest.url
          : (validUrls[idx] ?? validUrls[0])
      if (!candidateUrl) {
        enrichedDeliveries.push(delivery)
        continue
      }
      const repoPath = await this.resolveRepoPathForDelivery(delivery, input.fallbackRepoPath)
      if (!repoPath) {
        enrichedDeliveries.push(delivery)
        continue
      }
      try {
        const record = this.supervisor.trackFromCodeDelivery(delivery, {
          prUrl: candidateUrl,
          prNumber: delivery.pullRequest?.number ?? parsePrNumberFromUrl(candidateUrl),
          repoPath,
          botId: input.botId,
          sessionId: input.sessionId,
          pollImmediately: input.pollImmediately
        })
        trackedRecords.push(record)
        trackedUrlSet.add(record.prUrl)
        enrichedDeliveries.push(attachPullRequestStateToDelivery(delivery, record))
      } catch {
        enrichedDeliveries.push(delivery)
      }
    }

    const fallbackRepo = input.fallbackRepoPath?.trim()
    if (fallbackRepo) {
      for (const prUrl of validUrls) {
        if (trackedUrlSet.has(prUrl)) {
          continue
        }
        try {
          const record = this.supervisor.trackPullRequest({
            prUrl,
            prNumber: parsePrNumberFromUrl(prUrl),
            repoPath: fallbackRepo,
            botId: input.botId,
            sessionId: input.sessionId,
            pollImmediately: input.pollImmediately
          })
          trackedRecords.push(record)
          trackedUrlSet.add(record.prUrl)
        } catch {
          // Skip invalid references safely.
        }
      }
    }

    return { deliveries: enrichedDeliveries, trackedRecords }
  }

  untrackForSession(sessionId: string | null | undefined): number {
    const sid = sessionId?.trim()
    if (!sid) {
      return 0
    }
    let removed = 0
    for (const record of this.supervisor.listRecords()) {
      if (record.sessionId === sid && this.supervisor.untrackPullRequest(record.id)) {
        removed += 1
      }
    }
    return removed
  }

  untrackForBot(botId: string | null | undefined): number {
    const bid = botId?.trim()
    if (!bid) {
      return 0
    }
    let removed = 0
    for (const record of this.supervisor.listRecords()) {
      if (record.botId === bid && this.supervisor.untrackPullRequest(record.id)) {
        removed += 1
      }
    }
    return removed
  }

  listTracked(): PelagoPrTrackRecord[] {
    return this.supervisor.listRecords()
  }

  dispose(): void {
    this.supervisor.dispose()
  }
}

export const createRuntimePelagoPrCi = (
  runtime: OrcaRuntimeService,
  options?: Partial<PelagoPrCiSupervisorOptions>
): PelagoPrCiRuntimeService => new PelagoPrCiRuntimeService(() => runtime, options)
