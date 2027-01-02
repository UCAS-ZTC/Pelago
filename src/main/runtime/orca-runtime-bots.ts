import type { BotSessionHooks } from '../bots/bot-turn-ended'
import { UNSET_BOT_SESSION_HOOKS } from '../bots/bot-session-hooks-unset'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { AgentStatusOrchestrationContext } from '../../shared/agent-status/contracts/agent-status-types'
import type { BotAccessRequestWatch } from '../bots/bot-access-request-watch'
import type { ConnectorGitHubInstallations } from '../connector-cloud/connector-github-installations'
import { BotChangeNotices } from '../bots/bot-change-notices'
import { deleteAutomationsOfBot } from '../bots/bot-automations-removal'
import { syncBotAutomationAgents } from '../bots/bot-automation-agent-sync'
import { BotController } from '../bots/bot-controller'
import {
  BotLookAroundStore,
  lookAroundFileIo,
  lookAroundStoreFile
} from '../bots/bot-look-around-store'
import { botsRootFolder, localBotHomeFilesystem } from '../bots/bot-home'
import { journaledItemsNotice } from '../bots/bot-memory-journal-runtime'
import type { BotSharePicksStore } from '../bots/sharing/bot-share-picks-store'
import type { BotShareDownloadPolicy } from '../bots/sharing/bot-share-receive'
import type { BotShareService } from '../bots/sharing/bot-share-service'
import { LazyBotShareServices, type BotShareClientSource } from './orca-runtime-bot-shares'
import { runtimeBotWork, type BotWorkRuntime } from '../bots/bot-work-runtime'
import type { WorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { WorkspaceLineage } from '../../shared/worktree/lineage-types'
import { BotsDbWorkerClient } from '../bots/db-worker/bots-db-worker-client'
import { createModelLedgerRemote, pelagoModelLedgerStoreFile } from '../bots/db-worker/pelago-model-ledger-ops'
import { bindHostModelLedgerWorker } from '../bots/pelago-model-routing/pelago-model-ledger-singleton'
import { registerModelUsageRecordedListener } from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import { registerModelRoutingDepartmentsReader } from '../bots/pelago-model-routing/pelago-org-departments-readonly'
import { profileAccountUserId } from '../orca-profiles/profile-account-user-id'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { OrcaRuntimeWithLinearCommands } from './integrations/linear/linear-commands'
import { watchBotSettingsChangeSources } from '../bots/bot-settings-change-sources'
import type { BotChangeScope } from '../../shared/bots/bot-change-scope'
import type { BotChatTreeIndex } from '../bots/bot-chat-tree-index'
import { BotChatTreeWorkerCache } from '../bots/bot-chat-tree-worker-cache'
import { pairedBotRosterCache } from '../bots/paired-bot-rosters'
import type { DispatchRowChange } from './orchestration/db/worker-status-notice'
import { runtimeBotItems } from '../bots/runtime-bot-items'
import { botItemOfReport } from '../bots/bot-item-report-fact'
import { botItemOwnerOfMail } from '../bots/bot-item-owner-admission'
import { UnsettledBotSessions } from '../bots/bot-unsettled-sessions'
import { ZtcCardsHost } from '../bots/ztc-cards/ztc-cards-host'
import { PelagoArtifactsHost } from '../bots/pelago-artifacts/pelago-artifacts-host'
import { createRuntimePelagoPipelines } from '../bots/pelago-pipelines/pelago-pipelines-host'
import { createRuntimeZtcEvents } from '../bots/ztc-events/ztc-event-runtime-wiring'
import { createRuntimePelagoOrg } from '../bots/pelago-org/pelago-org-host'
import { createRuntimePelagoPrCi } from '../bots/pelago-pr-ci/pelago-pr-ci-runtime-service'
import { createRuntimePelagoDesktopBriefing } from '../bots/pelago-org/pelago-desktop-briefing-scheduler'
import { createRuntimePelagoReferences } from '../references/pelago-reference-runtime-adapter'
import { emitWorkerDispatchSettledToZtcEvents } from '../bots/ztc-events/ztc-event-producers'
import { createRuntimeImBridge } from '../im-bridge/im-bridge-runtime-service'
import { createRuntimePelagoA2a } from '../pelago-a2a/pelago-a2a-runtime-service'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { wireExternalCliGateToRuntime } from '../agent-hooks/gate/hook-gate-runtime-wiring'

export abstract class OrcaRuntimeWithBots extends OrcaRuntimeWithLinearCommands {
  /** Set at construction (orcad: as its account installs); a profile switch publishes another
   *  active profile while this store lives on. */
  protected servedOrcaProfileId: string | null = null

  serveOrcaProfile(profileId: string): void {
    this.servedOrcaProfileId = profileId
  }
  /** The host's access-request store, once the desktop connector starts it; null on a host without one. */
  botAccessWatch: Pick<BotAccessRequestWatch, 'list' | 'answered'> | null = null
  /** The host's GitHub orgs as its connector says them; null on a host without a connector. */
  connectorGitHubInstallations: Pick<ConnectorGitHubInstallations, 'track'> | null = null

  private readonly botWriteListeners = new Set<() => void>()
  readonly unsettledBotSessions = new UnsettledBotSessions()

  /** Every bot record save or removal on this host, for its own readers (webhooks, avatars, the
   *  connector's hello); clients hear `botsChanged`. */
  onBotsWritten(listener: () => void): () => void {
    this.botWriteListeners.add(listener)
    return () => this.botWriteListeners.delete(listener)
  }

  readonly bots = new BotController({
    getStore: () => this.store,
    notifyBotsWritten: (catalogChanged) => {
      this.botChatTreeIndex?.botCatalogChanged()
      if (catalogChanged) {
        this.notifyReposChanged()
      }
      this.botWriteListeners.forEach((listener) => listener())
      this.botChangeNotices.changed({ kinds: ['bot'] })
    },
    createFolderWorkspace: async (input) =>
      (await this.projectGroups.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace: (id) =>
      this.projectGroups.deleteFolderWorkspace(id, {
        discardUnsavedDrafts: true,
        allowBotHome: true
      }),
    deleteBotAutomations: (botId) =>
      deleteAutomationsOfBot(this.store?.listAutomations?.() ?? [], botId, (id) =>
        this.deleteAutomation(id)
      ),
    botAgentChanged: (bot) =>
      void syncBotAutomationAgents(this.store?.listAutomations?.() ?? [], bot, (id, agentId) =>
        this.updateAutomation(id, { agentId })
      ).catch((error: unknown) => {
        console.warn("[bots] could not move the bot's automations to its new agent", error)
      }),
    leaveBotGroups: (botId) => this.leaveBotGroups(botId),
    botsRoot: () => botsRootFolder(),
    slackIconsRoot: () => join(getProfileUserDataPath(), 'bot-slack-icons'),
    filesystem: localBotHomeFilesystem,
    accountUserId: () =>
      this.servedOrcaProfileId
        ? profileAccountUserId(this.servedOrcaProfileId, getProfileUserDataPath())
        : null,
    forgetBot: (botId) => {
      void this.botSharePicks()
        .then((picks) => picks.forget(botId))
        .catch(() => undefined)
      this.lookAround.forget(botId)
      this.unsettledBotSessions.forget(botId)
      void this.botWork.forgetBot(botId)
      void this.botCards.removeByBot(botId)
      void this.pelagoArtifacts.removeByBot(botId)
      this.pelagoPipelines.onBotUnavailable(botId, 'Bot was removed during pipeline execution.')
      this.pelagoPrCi.untrackForBot(botId)
      this.bots.memory.removed(botId)
      void this.bots.slackIcons.forget(botId).catch(() => undefined)
    }
  })

  private readonly shareServices = new LazyBotShareServices({
    listAutomations: () => this.store?.listAutomations?.() ?? [],
    listRepos: () => this.listRepos()
  })

  /** Each bot's last published picks on this host; kept apart from the cloud client so a delete
   *  clears them on a runtime that never shares. */
  botSharePicks(): Promise<BotSharePicksStore> {
    return this.shareServices.picks()
  }

  /** The desktop app hands in its Orca Cloud client and where shared bots download; the headless
   *  runtime has none. */
  setBotShareClient(client: BotShareClientSource, download: BotShareDownloadPolicy): void {
    this.shareServices.setClient(client, download)
  }

  /** Sharing bots by link, loaded and made on first use (it needs the app's data folder). */
  botShares(): Promise<BotShareService> {
    return this.shareServices.service()
  }

  /** The scheduler's per-automation lane once bot automations bind to it; until then nothing runs there. */
  inAutomationLane: <T>(automationId: string, operation: () => Promise<T>) => Promise<T> = (
    _automationId,
    operation
  ) => operation()

  private botSessionHooks: BotSessionHooks = UNSET_BOT_SESSION_HOOKS

  /** Set by the runtime: a bot turn ended (bot-request-outcome.ts); a member session's group room;
   *  a bot's other chats lately; an owner item change's mail. */
  get botSessions(): BotSessionHooks {
    return this.botSessionHooks
  }

  /** With the real hooks in, item mail a restart left owed goes out, scheduler or not. */
  set botSessions(hooks: BotSessionHooks) {
    this.botSessionHooks = hooks
    this.botItems.startRecovery()
    this.botJournal.catchUp()
  }

  /** Each bot's looks and Up next, on this host. */
  readonly lookAround = new BotLookAroundStore(
    lookAroundFileIo(() => lookAroundStoreFile(getProfileUserDataPath())),
    () => {
      // A look or tidy-up marks its run's chat as no chat of the bot's.
      this.botChatTreeIndex?.lookAroundChanged()
      this.botChangeNotices.changed({ kinds: ['lookAround', 'chats'] })
    }
  )

  /** Each pane's Dispatch, as worktree ps reads it, for bot Activity. */
  agentOrchestrationByPaneKey(): Record<string, AgentStatusOrchestrationContext> | undefined {
    return this.agentOrchestrationProjection.buildByPaneKey()
  }

  /** The paired servers' rosters as last read, for an `@` pick and a send that misses here. */
  readonly pairedBotRosters = pairedBotRosterCache(this)

  /** What the work record reads: orchestration, worktrees and the conversation store. */
  private readonly botWorkRuntime: BotWorkRuntime = {
    getOrchestrationDb: () => this.getOrchestrationDb(),
    resolveOrchestrationWorkerServer: (selector) => this.resolveOrchestrationWorkerServer(selector),
    callOrchestrationWorkerServer: (...args) => this.callOrchestrationWorkerServer(...args),
    getOrchestrationFleetAgentStatusSnapshot: (...args) =>
      this.getOrchestrationFleetAgentStatusSnapshot(...args),
    ensureStructuredAgentSessionHost: () => this.ensureStructuredAgentSessionHost(),
    // Read per call: the host binds it after this field initializes.
    getAgentStatusSnapshotFn: () => this.getAgentStatusSnapshotFn?.() ?? [],
    showManagedTerminalWorkspace: (...args) => this.showManagedTerminalWorkspace(...args),
    linkStore: () => this.store
  }

  /** The runtime's one bots DB worker: every bot store's SQL runs in it, off this thread. */
  private readonly botsDb = new BotsDbWorkerClient()

  /** Off-main-thread SQLite storage diagnostics and space reclamation via `bots-db-worker`. */
  readonly pelagoStorage = this.botsDb.storage(new BotsDbWorkerClient())

  /** Off-main-thread FinOps & handoff-checkpoint SQLite ledger hosted in `bots-db-worker`. */
  readonly pelagoModelLedger = (() => {
    bindHostModelLedgerWorker(this.botsDb)
    return createModelLedgerRemote(this.botsDb, () => pelagoModelLedgerStoreFile(botsRootFolder()))
  })()
  readonly botWork = runtimeBotWork(this.botWorkRuntime, this.botsDb)
  readonly botCards = new ZtcCardsHost({ db: this.botsDb, notify: (scope) => this.botChangeNotices.changed(scope) })
  readonly pelagoArtifacts = new PelagoArtifactsHost({ db: this.botsDb, notify: (scope) => this.botChangeNotices.changed(scope) })

  /** Result-driven event engine (rules, causal trace, local webhook, 0-token card updates). */
  readonly ztcEvents = createRuntimeZtcEvents(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; ZtcEventsHost reads runtime lazily on dispatch.
    this as unknown as Parameters<typeof createRuntimeZtcEvents>[0],
    this.botsDb,
    this.botCards,
    () => this.botChangeNotices.changed({ kinds: ['events'] })
  )

  /** Pelago governance audit/proposals and zero-token event-driven hierarchical delegation host. */
  readonly pelagoOrg = (() => {
    const host = createRuntimePelagoOrg(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; PelagoOrgHost reads runtime lazily.
      this as unknown as Parameters<typeof createRuntimePelagoOrg>[0],
      this.botsDb,
      () => this.botChangeNotices.changed({ kinds: ['org'] }),
      () => this.store?.getSettings?.()?.uiLanguage
    )
    registerModelRoutingDepartmentsReader(() => host.listDepartmentsCached())
    registerModelUsageRecordedListener((botIds) => this.botChangeNotices.changed({ kinds: ['finops'], ...(botIds?.length ? { botIds } : {}) }))
    return host
  })()

  private readonly stopExternalCliGateWiring = wireExternalCliGateToRuntime({
    server: agentHookServer, listBots: () => this.bots.list(),
    getAllWorkspaceLineage: () => this.store?.getAllWorkspaceLineage?.() ?? {},
    notifyOrgChanged: () => this.botChangeNotices.changed({ kinds: ['org'] })
  })

  /** Pelago Phase 2 declarative SOP pipelines, 0-token quality gates, and model-swap eval host. */
  readonly pelagoPipelines = createRuntimePelagoPipelines(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; PelagoPipelinesHost reads runtime lazily.
    this as unknown as Parameters<typeof createRuntimePelagoPipelines>[0],
    this.botsDb,
    () => {
      this.botChangeNotices.changed({ kinds: ['pipelines'] })
      this.pelagoA2a.notifyPipelineProgress()
    }
  )

  /** Pelago Phase 3 A2A cross-team interoperability server & external peer registry (default OFF). */
  readonly pelagoA2a = createRuntimePelagoA2a(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; PelagoA2aRuntimeService reads runtime lazily.
    this as unknown as Parameters<typeof createRuntimePelagoA2a>[0],
    () => this.botChangeNotices.changed({ kinds: ['a2a'] })
  )

  /** Bidirectional Feishu & Telegram IM Remote Control Bridge (zero-bloat official protocols). */
  readonly imBridge = createRuntimeImBridge(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; ImBridgeRuntimeService reads runtime lazily.
    this as unknown as Parameters<typeof createRuntimeImBridge>[0],
    () => this.botChangeNotices.changed({ kinds: ['imBridge'] }),
    this.botsDb
  )

  /** Native desktop scheduler for daily/weekly briefings (independent of IM) & daytime combat memory catch-up. */
  readonly pelagoDesktopBriefing = createRuntimePelagoDesktopBriefing(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; PelagoDesktopBriefingScheduler reads runtime lazily.
    this as unknown as Parameters<typeof createRuntimePelagoDesktopBriefing>[0]
  )
  /** Bounded PR/CI lifecycle supervisor wired to bot deliveries, cancellations, and shutdown. */
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; PelagoPrCiRuntimeService reads runtime lazily.
  readonly pelagoPrCi = createRuntimePelagoPrCi(this as unknown as Parameters<typeof createRuntimePelagoPrCi>[0])
  /** Unified `@` pelago:// bidirectional reference host (12 kinds + 30-min scratch + temporalIndex + threadBrief clerk). */
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: OrcaRuntimeWithBots is only instantiated as OrcaRuntimeService; PelagoReferencesRuntimeFacade reads runtime lazily.
  readonly pelagoReferences = createRuntimePelagoReferences(this as unknown as Parameters<typeof createRuntimePelagoReferences>[0])

  private readonly botJournal = journaledItemsNotice(this, (scope) =>
    this.botChangeNotices.changed(scope)
  )

  /** What each bot is doing for its owner and needs from them, on this host. */
  readonly botItems = runtimeBotItems({
    db: this.botsDb,
    workRuntime: this.botWorkRuntime,
    bots: () => this.bots.list(),
    store: () => this.store,
    // Closed items also go to each bot's memory/journal/ and the ZTC event bus.
    notify: (scope) => {
      this.botJournal(scope)
      this.ztcEvents.onBotChangeScope(scope)
    },
    sendMail: (mail) => this.botSessions.sendItemMail(mail)
  })

  protected override structuredMailReportItem = botItemOfReport(this.botItems)

  protected override structuredMailItemOwner = botItemOwnerOfMail(() => this.bots.list())

  abstract deleteAutomation(id: string): Promise<{ removed: boolean; id: string }>
  abstract updateAutomation(id: string, updates: { agentId: Bot['agent'] }): Promise<unknown>

  protected abstract leaveBotGroups(botId: string): Promise<void>

  abstract listWorkspaceLineage(): Promise<Record<WorkspaceKey, WorkspaceLineage>>

  abstract showManagedTerminalWorkspace(
    ...args: Parameters<BotWorkRuntime['showManagedTerminalWorkspace']>
  ): ReturnType<BotWorkRuntime['showManagedTerminalWorkspace']>

  /** Debounced `botsChanged` for clients showing a bot; every source of change calls it. */
  protected readonly botChangeNotices = new BotChangeNotices({
    emit: (scope) => {
      this.notifier?.botsChanged?.(scope)
      this.emitClientEvent({ type: 'botsChanged', ...scope })
    },
    hasBots: () => this.bots.list().length > 0,
    needsYouCounts: () => this.botItems.needsYouCounts(Date.now())
  })

  /** Each bot's chats-tree base between reads, kept from the record store's and database's own
   *  changes; set once the runtime is built (bot-chat-tree-host). */
  botChatTreeIndex: BotChatTreeIndex | null = null
  /** Settled workers the chats tree read, kept until their Dispatch's rows change. */
  readonly botChatTreeWorkers = new BotChatTreeWorkerCache()

  // Every window's and phone's settings rows re-read on what changes them from outside their settings.
  protected readonly stopSettingsChangeSources = watchBotSettingsChangeSources(() =>
    this.botChangeNotices.changed({ kinds: ['settings'] })
  )

  /** Something a bot's settings or cards show changed on this host; windows and phones re-read.
   *  Unscoped, every reader re-reads. */
  notifyBotsChanged(scope: BotChangeScope = {}): void {
    // A one-shot retry belongs to the local owner, never coalesce it with other bot changes.
    return scope.modelSyncWarning ? this.notifier?.botsChanged?.(scope) : this.botChangeNotices.changed(scope)
  }

  /** This host's waiting access requests changed; windows and phones re-read them. */
  notifyBotAccessRequestsChanged(): void {
    this.botChangeNotices.changed({ kinds: ['access'] })
  }

  /** A group's room, members or latest message changed; windows and phones re-read the groups, and
   *  open rooms of `groupIds` (every room when absent) re-read their page. */
  notifyBotGroupsChanged(groupIds?: readonly string[]): void {
    this.botChangeNotices.changed({ kinds: ['groups'], ...(groupIds ? { groupIds } : {}) })
  }

  /** A paired server's worker verdicts changed: their bots re-read (all, if a bot can't be read). */
  protected botFederatedWorkersChanged(dispatchIds: readonly string[]): void {
    this.botChatTreeWorkers.drop(dispatchIds)
    this.botItems.workersWritten(dispatchIds)
    const botIds = this.botChatTreeIndex?.ownersOf(dispatchIds) ?? null
    if (botIds?.length !== 0) {
      this.botChangeNotices.changed({ ...(botIds ? { botIds } : {}), kinds: ['workers'] })
    }
  }

  protected botDispatchChanged(dispatchId: string | null, change: DispatchRowChange): void {
    this.botChatTreeWorkers.rowChanged(dispatchId, change)
    this.botItems.workersWritten(dispatchId === null ? [] : [dispatchId], change === 'deleted')
    if (change !== 'deleted') {
      this.botItems.dispatchChanged(dispatchId)
      emitWorkerDispatchSettledToZtcEvents(this, dispatchId)
    }
    if (this.botChatTreeIndex) {
      this.botChatTreeIndex.dispatchLinkChanged(dispatchId, change)
    } else {
      this.botChangeNotices.changed({ kinds: ['workers'] })
    }
  }

  /** Releases bot host watchers, webhook listener, card/event stores, and the shared DB worker. */
  async disposeBotsHost(): Promise<void> {
    this.stopExternalCliGateWiring(); registerModelRoutingDepartmentsReader(null)
    registerModelUsageRecordedListener(null); bindHostModelLedgerWorker(null)
    for (const stop of this.stopSettingsChangeSources) { stop() }
    await this.imBridge.flushPersistence().catch(() => undefined)
    this.pelagoDesktopBriefing.dispose(); this.imBridge.dispose()
    await this.pelagoA2a.dispose().catch(() => undefined); await import('../browser/mv3-extension/mv3-bridge-service').then((m) => m.stopPelagoMv3BrowserBridge()).catch(() => undefined)
    this.botChangeNotices.dispose(); this.botCards.dispose(); this.pelagoArtifacts.dispose()
    this.pelagoPipelines.dispose(); this.pelagoPrCi.dispose(); this.pelagoReferences.dispose(); this.pelagoOrg.dispose()
    await this.ztcEvents.dispose(); this.botsDb.dispose()
    void import('../bots/pelago-model-routing/pelago-model-ledger-store').then((m) => m.closeHostModelLedgerStore()).catch(() => undefined)
  }
}
