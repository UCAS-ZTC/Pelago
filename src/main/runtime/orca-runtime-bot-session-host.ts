import { conversationActsForOwner } from '../bots/bot-conversation-owner'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { BotGroupStore } from '../bots/bot-group-store'
import { botGroupSessionMembershipCurrent } from '../bots/bot-group-session-access'
import { botOfSession } from '../bots/bot-session-tabs'
import { isStructuredWorkerSession } from './rpc/server/workspace-cli-session-guard'
import type { OrcaRuntimeService } from './orca-runtime'
import { sessionRepliesInSlack } from '../external-conversations/external-conversation-links'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import { botLinkedSkillsFolder } from '../bots/bot-skill-projects'
import { companyToolStates } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { botStructuredSessionWiring, type WiredBot } from '../bots/bot-structured-session-wiring'
import { botChatJournal } from '../bots/bot-chat-reads'
import { readCutWorkState } from '../bots/bot-cut-work'
import { finishedJobChats } from '../bots/bot-finished-job-chats'
import type { RuntimeStore } from './construction/runtime-store-contract'
import type { AdmittedMessage } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { CutWork } from '../native-chat/agent-session-wire/recovery/structured-agent-session-cut-work'
import { isStructuredAttentionMuted } from './agent-session/lifecycle/structured-agent-session-mobile-attention'
import { readHostBotWorkspacePlace } from '../bots/bot-workspace-place'
import { loadedBotGroupHomeFolderIds } from '../bots/bot-group-runtime'
import { collectRuntimeRegisteredNonBotWorkspaces } from '../bots/pelago-registered-workspaces'
import { resolveRuntimeSessionExtraReadPlaces } from '../bots/owner-named-places/approved-external-read-places'
import { canBotReadArtifact } from '../bots/pelago-artifacts/pelago-artifact-access'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import type { BotWorkspacePlace } from '../../shared/bots/bot-spawned-agent-mute'
import { listeningClients } from './orchestration/federation/client-asks/client-ask-listeners'
import { createPelagoDirectCollabServices } from '../pelago-direct/pelago-direct-collab-services'
import { createRuntimeEmployeeActionDesk } from '../employee-actions/employee-action-runtime'
import { installToolSignInFollowUp } from '../bots/pelago-company-tools/pelago-tool-sign-in-done'
import { installToolEntrance } from '../pelago-tools/entrance/tool-entrance-runtime'
import { OrcaRuntimeWithBots } from './orca-runtime-bots'

/** The bot side of the structured chat host and phone attention, layered on the bots it reads. */
export abstract class OrcaRuntimeWithBotSessionHost extends OrcaRuntimeWithBots {
  protected abstract scrubBotToolSecrets(bot: WiredBot): Promise<void>

  /** A bot session's gate on a queued message; the runtime overrides it. */
  protected assertStructuredQueuedMessageAllowed(_sessionId: string, _messageId: string): void {}

  private readonly wiredBotLookup = createBotLookupIndex(() => this.wiredBots())

  /** The linked-project skills folder every chat of the bot homed at this workspace loads. */
  botLinkedSkillsFolderOfHome(workspaceId: string | null | undefined): string | null {
    const bot = this.wiredBotLookup.byHome(workspaceId)
    // Unlinking every project hides its skills at once, before the folder's links are removed.
    return bot?.skillProjects?.length ? botLinkedSkillsFolder(bot.id) : null
  }

  /** The bots on this host's store, read per call. */
  protected wiredBots(): readonly WiredBot[] {
    return this.store?.getBots?.() ?? []
  }

  /** The structured host's bot side: their sessions' tools and memory, Look around, and the queued-message gate. */
  protected botStructuredSessionHostDeps(store: () => RuntimeStore) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: concrete runtime subclass is OrcaRuntimeService.
    const runtime = this as unknown as OrcaRuntimeService
    const collab = createPelagoDirectCollabServices(runtime)
    installToolEntrance(runtime)
    installToolSignInFollowUp(runtime)
    companyToolStates().onChange(() => runtime.notifyBotsChanged?.({ kinds: ['settings'] }))
    return {
      cutWorkState: (cut: CutWork) => readCutWorkState(runtime, cut),
      finishedChats: (sessionIds: readonly string[]) => finishedJobChats(runtime, sessionIds),
      owedItemAttachmentUploads: (stateDirectory: string, root: string) =>
        this.botItems.owedCommentAttachmentUploads(stateDirectory, root),
      ...botStructuredSessionWiring({
        store,
        botsAtInstall: this.store?.getBots?.() ?? [],
        bots: this.bots,
        chats: botChatJournal(),
        work: this.botWork,
        lookAround: this.lookAround,
        requestTurnEnded: (sessionId, turnId, ended) =>
          this.botSessions.turnEnded(sessionId, turnId, ended),
        turnReplied: (sessionId, turnId) => this.botSessions.turnReplied(sessionId, turnId),
        recentChats: (botId, sessionId) => this.botSessions.recentChats(botId, sessionId),
        unansweredQuestionNote: (...args) => this.botSessions.unansweredQuestionNote(...args),
        botChats: (bot, sessionId) => this.botSessions.chatsOf(bot, sessionId),
        pairedBotRosters: this.pairedBotRosters.read,
        clientName: (installationId) => listeningClients(this, installationId)[0]?.name ?? null,
        scrubToolSecrets: (bot) => this.scrubBotToolSecrets(bot),
        listDepartments: () =>
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: concrete runtime subclass owns pelagoOrg.
          (this as unknown as OrcaRuntimeService).pelagoOrg.listDepartments(),
        listRegisteredWorkspaces: () => {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: concrete runtime subclass is OrcaRuntimeService.
          const rt = this as unknown as OrcaRuntimeService
          return collectRuntimeRegisteredNonBotWorkspaces(rt, {
            botGroupHomeFolderIds: loadedBotGroupHomeFolderIds(rt)
          })
        },
        resolveSessionExtraReadPlaces: (sessionId) =>
          resolveRuntimeSessionExtraReadPlaces(runtime, sessionId, { actsForOwner: true }),
        saveVerifiedArtifact: (artifact) =>
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: concrete runtime subclass owns pelagoArtifacts.
          (this as unknown as OrcaRuntimeService).pelagoArtifacts.save(artifact),
        loadVerifiedArtifact: async (artifactId, caller) => {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: concrete runtime subclass owns pelagoArtifacts & bots.
          const rt = this as unknown as OrcaRuntimeService
          const artifact = await rt.pelagoArtifacts.get(artifactId, true)
          if (!artifact) {
            return null
          }
          const verifiedOwner = caller.actsForOwner === true
          if (caller.botId) {
            const callerBot = rt.bots?.list?.().find((b) => b.id === caller.botId)
            if (!callerBot || callerBot.paused) {
              return null
            }
            const allowed = await canBotReadArtifact({
              runtime: rt,
              callerBot,
              verifiedSessionId: caller.sessionId,
              actsForOwner: verifiedOwner,
              artifact
            })
            return allowed ? artifact : null
          }
          if (caller.isStructuredWorkerSession === true) {
            return artifact.sessionId === caller.sessionId ? artifact : null
          }
          return verifiedOwner ? artifact : null
        },
        readSessionActsForOwner: (sessionId) => conversationActsForOwner(runtime, sessionId),
        getOrchestrationDb: () => runtime.getOrchestrationDb(),
        isSessionBotOwned: (sessionId) => {
          if (
            isBotGroupMemberSession(sessionId) ||
            botOfSession(this.bots, sessionId) !== null ||
            this.bots.list().some((bot) => bot.chatSessionId === sessionId) ||
            Boolean(runtime.pelagoPipelines?.getBoundBotIdForSession?.(sessionId)) ||
            runtime.pelagoPipelines?.hasActivePipelinesForSession?.(sessionId) === true ||
            runtime.pelagoPipelines?.isIsolatedWorktreeSession?.(sessionId) === true
          ) {
            return true
          }
          try {
            const db = runtime.getOrchestrationDb()
            return (
              new BotGroupStore(db).memberOf(sessionId) !== null ||
              isStructuredWorkerSession(sessionId, db, { requireDb: true })
            )
          } catch {
            return true
          }
        }
      }),
      assertQueuedMessageAllowed: (sessionId: string, messageId: string) =>
        this.assertStructuredQueuedMessageAllowed(sessionId, messageId),
      pelagoDirectCollab: collab,
      employeeActions: createRuntimeEmployeeActionDesk({
        runtime,
        collab,
        readSessionActsForOwner: (sessionId) => conversationActsForOwner(runtime, sessionId)
      }),
      onMessageAdmitted: (message: AdmittedMessage) => this.onChatMessageAdmitted(message),
      // The read gate's group membership, so published command availability follows it.
      sessionMembershipCurrent: (sessionId: string) =>
        botGroupSessionMembershipCurrent(
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this abstract base is only ever instantiated as OrcaRuntimeService, its sole concrete subclass.
          this as unknown as OrcaRuntimeService,
          sessionId
        )
    }
  }

  abstract onChatMessageAdmitted(message: AdmittedMessage): void

  abstract isWorkspaceNotificationMuted(workspaceId: string): boolean

  readBotWorkspacePlace(
    workspaceId: string,
    executionHostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
  ): BotWorkspacePlace {
    return readHostBotWorkspacePlace(this.store, workspaceId, executionHostId, () =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this abstract base is only ever instantiated as OrcaRuntimeService.
      loadedBotGroupHomeFolderIds(this as unknown as OrcaRuntimeService)
    )
  }

  /** A chat's phone attention: muted by its workspace's filters or its bot's switches, with its group room. */
  protected botAttentionDeliveryDeps() {
    const isWorkspaceMuted = (id: string) => this.isWorkspaceNotificationMuted(id)
    type Muted = Parameters<typeof isStructuredAttentionMuted>
    return {
      isMuted: (scope: Muted[1], news: Muted[2], options?: Muted[3]) =>
        isStructuredAttentionMuted(
          { isWorkspaceMuted, bots: () => this.wiredBotLookup.byHomeList(scope.workspaceId) },
          scope,
          news,
          options
        ),
      readBotWorkspacePlace: (scope: Muted[1]) =>
        this.readBotWorkspacePlace(scope.workspaceId, scope.executionHostId),
      readBotGroupRoom: (sessionId: string) => this.botSessions.groupRoomOf(sessionId),
      repliesInSlack: (id: string) => !!this.store && sessionRepliesInSlack(this.store, id)
    }
  }
}
