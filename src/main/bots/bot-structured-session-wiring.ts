// A host's structured-session wiring for bots: preambles, own tools, the turn context, and look-around turns.
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import { createBotModelFabricSessionWiring } from './bot-model-fabric-wiring'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { KnownPairedBotRoster } from './paired-bot-rosters'
import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import { botHomeFolder, localBotHomeFilesystem } from './bot-home'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import type { BotLookAroundStore } from './bot-look-around-store'
import type { BotTurnNoteRead } from './bot-active-work'
import {
  sessionHostMcpChanges,
  sessionLaunchToolsChanged,
  sessionLaunchToolsOutdated,
  sessionMcpLaunchTools,
  type SessionLaunchedTools
} from '../mcp-servers/session-mcp-launch'
import { sessionHostMcpDelivered } from '../mcp-servers/session-host-mcp-delivery'
import { createBotTurnContext } from './bot-turn-context'
import { withZtcSharedTurnContext } from './ztc-shared/ztc-shared-turn-sync'
import {
  appendSharedDeliverablesSection,
  resolveSharedDeliverableZonesForBot
} from './pelago-shared-deliverables'
import {
  appendZtcTeamRoster,
  syncZtcSharedSkillsForBot
} from './ztc-shared/ztc-shared-defaults-and-skills'
import { ztcBotSharedSkillsEnabled } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import type { TurnEndedVerdict } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { BotChatJournal } from './bot-turn-rows'
import type { BotRecentChatsSection } from './bot-recent-chats'
import { BOT_FIRST_RUN_RULES, botSessionAgent } from './bot-preamble'
import { linkBotOwnSkills } from './bot-own-skills'
import { botSessionInstructions } from './bot-session-instructions'
import { createBotSessionMentions } from './bot-session-mentions'
import type { BotController } from './bot-controller'
import type { BotWorkRecord } from './bot-work-record'
import {
  botLinkedSkillsFolder,
  linkedSkillListing,
  linkedSkillProjects
} from './bot-skill-projects'
import {
  linkedSkillsSection,
  NO_LINKED_SKILLS,
  type LinkedSkills
} from '../native-chat/native-chat-skill-roots'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { mintPelagoDirectBotIdentityTools } from '../pelago-direct/pelago-direct-bot-token'
import { buildPelagoEmployeeIdePersona } from './pelago-employee-ide-persona'
import {
  appendRegisteredWorkspacesSection,
  createStoreRegisteredWorkspacesLister,
  type RegisteredReadableWorkspace
} from './pelago-registered-workspaces'

/** The agents that reload a watched skills folder mid-chat (checked on Claude 2.1.319, Codex 0.163). */
const LIVE_SKILLS_PROVIDERS = new Set(['claude', 'codex'])

/** A bot as the session host's wiring sees it. */
export type WiredBot = Bot

export function botStructuredSessionWiring(deps: {
  /** The host's bots, and its projects, which bots link for skills. */
  store: () => {
    getBots?: () => readonly Bot[]
    getRepos: () => readonly Repo[]
    getFolderWorkspaces?: () => readonly FolderWorkspace[]
    getProjectGroups?: () => readonly ProjectGroup[]
    getSettings?: () => { pelagoDefaultModelFabric?: ModelFabricSelectionRef | null; uiLanguage?: string }
  }
  /** First-run setup's end, and each bot's MEMORY.md as Orca last recorded it. */
  bots: Pick<BotController, 'endFirstRun' | 'memory'>
  /** The bot's chats as a turn end reads them. */
  chats: BotChatJournal
  /** Which worker a turn's conversation handed its code work to. */
  work: Pick<BotWorkRecord, 'turnNote' | 'handedOver' | 'turnEnded'>
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp' | 'lookTurnIsQuiet'>
  /** A turn ended: one that worked on another bot's request and left it unanswered tells that bot. */
  requestTurnEnded?: (sessionId: string, turnId: string, ended?: TurnEndedVerdict) => void
  /** A turn's reply is final, before work it started finishes: a group member's goes to its room. */
  turnReplied: (sessionId: string, turnId: string) => void
  /** The bots the host holds when this is installed; none when it has no store yet. */
  botsAtInstall?: readonly Bot[]
  /** What the bot's other chats did lately, as a turn of this chat may hear of it. */
  recentChats?: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  /** The every-fifth-turn note on questions an owner chat left unanswered; null on other turns. */
  unansweredQuestionNote?: BotTurnNoteRead
  /** A bot's chats on this host, each with whether it takes mail, as `sessionId` asks. */
  botChats?: (bot: Bot, sessionId: string) => Promise<readonly BotChatRow[]>
  /** The bots on these paired servers as last read, without waiting on the network. */
  pairedBotRosters?: (servers: ReadonlySet<string>) => Promise<readonly KnownPairedBotRoster[]>
  /** A paired computer's name while it is connected; null otherwise. */
  clientName?: (installationId: string) => string | null
  /** Moves saved values an older Orca left behind out of reach; a launch waits for it. */
  scrubToolSecrets?: (bot: Bot) => Promise<void>
  /** Pelago company departments for effective reporting line & department charter/memory injection. */
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  /** Owner-registered non-bot local workspaces readable by bot sessions (read-only). */
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  /** Persists a VerifiedArtifact produced inside Pelago Direct turns. */
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: {
      botId?: string | null
      sessionId: string
      actsForOwner?: boolean
      isStructuredWorkerSession?: boolean
    }
  ) => Promise<PelagoVerifiedArtifact | null>
  /** Returns false when a bot session acts for an external teammate or connector origin. */
  readSessionActsForOwner?: (sessionId: string) => boolean
}): Required<
  Pick<
    StructuredAgentSessionRuntimeDeps,
    | 'resolveSessionInstructions'
    | 'resolveSessionToolServers'
    | 'launchTools'
    | 'resolveSessionLinkedSkills'
    | 'prepareSessionLinkedSkills'
    | 'reportSessionLinkedSkills'
    | 'prepareSessionLaunch'
    | 'turnContext'
    | 'readOnlySession'
    | 'quietTurnEnd'
    | 'isBotHome'
  >
> &
  ReturnType<typeof createBotModelFabricSessionWiring> &
  Pick<
    StructuredAgentSessionRuntimeDeps,
    'readSessionActsForOwner' | 'readUiLanguage' | 'listRegisteredWorkspaces'
  > {
  const lookup = createBotLookupIndex(() => deps.store().getBots?.() ?? [])
  const botById = (botId: string): Bot | undefined => lookup.byId(botId)
  /** Only a new bot's Chat runs first run; its automations and threads run in the same home without. */
  const inFirstRun = (botId: string, sessionId: string): boolean =>
    botById(botId)?.firstRun === true && botById(botId)?.chatSessionId === sessionId
  /** The projects each session's launch scanned, so a later link is told apart from them. */
  const launchScans = new Map<string, readonly string[] | null>()
  /** The tools each chat's running agent launched with; a chat with none here never refreshes.
   *  Every chat that got host servers is here, so the oldest fall out past a bound. */
  const launchedTools = new BoundedMap<string, SessionLaunchedTools>({ maxEntries: 2_000 })
  /** Chats whose agent loaded the bot's folder and rereads it: a change needs only the names. */
  const liveSkills = new Set<string>()
  const readUiLanguage = (): string | undefined => deps.store().getSettings?.()?.uiLanguage
  const listRegisteredWorkspaces =
    deps.listRegisteredWorkspaces ?? createStoreRegisteredWorkspacesLister(deps.store)
  const turnContext = withZtcSharedTurnContext(
    createBotTurnContext(
      localBotHomeFilesystem,
      {
        rules: (botId, sessionId) => (inFirstRun(botId, sessionId) ? BOT_FIRST_RUN_RULES : null),
        ownerTurnEnded: (botId, sessionId) => {
          if (inFirstRun(botId, sessionId)) {
            void deps.bots.endFirstRun(botId).catch(() => {})
          }
        }
      },
      deps.chats,
      (sessionId, message) => deps.work.turnNote(sessionId, message),
      deps.bots.memory,
      {
        projects: (botId) => botById(botId)?.skillProjects ?? null,
        launchScanned: (sessionId) => launchScans.get(sessionId) ?? null,
        listed: async (botId, projects, sessionId) => {
          const repos = deps.store().getRepos()
          if (!liveSkills.has(sessionId)) {
            const linked = await linkedSkillListing(projects, repos)
            return linkedSkillsSection(linked, linked)
          }
          // The running agent rereads the folder, so it is brought up to date before the names go.
          const linked = await linkedSkillProjects({ skillProjects: [...projects] }, repos, botLinkedSkillsFolder(botId))
          return linkedSkillsSection(linked.projects, [], true)
        }
      },
      deps.recentChats,
      deps.unansweredQuestionNote,
      (botId) => botById(botId)?.name ?? null
    ),
    localBotHomeFilesystem,
    (botId) => botById(botId) ?? null,
    undefined,
    { ...(deps.listDepartments ? { listDepartments: deps.listDepartments } : {}), getLocale: readUiLanguage }
  )
  // The host's bots at install move their saved values out now, not when each next launches.
  const scrub = deps.scrubToolSecrets
  if (scrub) {
    void Promise.allSettled((deps.botsAtInstall ?? []).map((bot) => scrub(bot))).then((results) => {
      for (const r of results) {
        if (r.status === 'rejected') {
          console.warn("[bots] moving a bot's saved tool values failed; retry next launch", r.reason)
        }
      }
    })
  }
  /** Strictly matches bot-home workspaces (owns botToolsToken, shared deliverables & home skills). */
  const homeBotOfRecord = (record: AgentSessionRecord): Bot | null =>
    lookup.byHome(record.location.workspaceId)
  /** Resolves either the bot-home owner or a non-home code workspace's bound company employee persona. */
  const personaBotOfRecord = (record: AgentSessionRecord): Bot | null => {
    const home = homeBotOfRecord(record)
    if (home) {
      return home
    }
    if (record.personaBotId && isNativeLocalLocation(record.location)) {
      const bound = botById(record.personaBotId)
      if (bound && !bound.paused) {
        return bound
      }
    }
    return null
  }
  const sessionBotIds = new Map<string, string>()
  const liveDisabledHostMcpIds = (sessionId: string): readonly string[] | undefined => {
    const botId = sessionBotIds.get(sessionId)
    return botId ? (botById(botId)?.disabledHostMcpIds ?? []) : undefined
  }
  /** The bot's linked-skills folder brought up to date; rejects when it can't be. */
  const syncLinkedSkills = (bot: Bot): Promise<LinkedSkills> =>
    linkedSkillProjects(bot, deps.store().getRepos(), botLinkedSkillsFolder(bot.id))
  const mentions = createBotSessionMentions({
    botById,
    botChats: deps.botChats,
    pairedBotRosters: deps.pairedBotRosters,
    clientName: deps.clientName
  })
  return {
    resolveSessionInstructions: async (record, launchDirectory, linkedSkills, eachStart) => {
      const homeBot = homeBotOfRecord(record)
      if (!homeBot) {
        const personaBot = personaBotOfRecord(record)
        if (!personaBot) {
          return linkedSkills?.trim() ? linkedSkills : null
        }
        const departments = deps.listDepartments ? await deps.listDepartments().catch(() => []) : []
        return buildPelagoEmployeeIdePersona({
          bot: personaBot,
          departments,
          linkedSkills
        })
      }
      const base = await botSessionInstructions(turnContext, [homeBot], { ...record, instructionsEachStart: eachStart }, launchDirectory, linkedSkills)
      const withRoster = await appendZtcTeamRoster(
        base,
        homeBot,
        deps.store().getBots?.() ?? [],
        deps.listDepartments,
        readUiLanguage(),
        botSessionAgent(homeBot.agent, record.provider)
      )
      if (!withRoster || !deps.readSessionActsForOwner?.(record.sessionId)) {
        return withRoster
      }
      const departments = deps.listDepartments ? await deps.listDepartments().catch(() => []) : []
      const sharedZones = await resolveSharedDeliverableZonesForBot({
        bot: homeBot,
        actsForOwner: true,
        sessionId: record.sessionId,
        departments
      }).catch(() => [])
      const withShared = appendSharedDeliverablesSection(withRoster, sharedZones)
      return appendRegisteredWorkspacesSection(withShared, await listRegisteredWorkspaces().catch(() => []))
    },
    // The agent turned its roots down after launch: its next turn gets the list.
    reportSessionLinkedSkills: (sessionId, linkedSkills) => {
      // Later links reach it as a list with paths; an empty folder left it nothing to resend.
      liveSkills.delete(sessionId)
      if (linkedSkills !== null) {
        turnContext.linkedSkillsLaunched(sessionId, linkedSkills, false)
      }
    },
    // Every launch of a bot's chat, Look around too: a copy left in its config would be readable by it.
    prepareSessionLaunch: async (record) => {
      const bot = homeBotOfRecord(record)
      if (bot) {
        await deps.scrubToolSecrets?.(bot)
        await linkBotOwnSkills(botHomeFolder(bot)).catch((e: unknown) =>
          console.warn("[bots] the bot's own skills could not be linked", bot.id, e)
        )
        await syncZtcSharedSkillsForBot(botHomeFolder(bot), ztcBotSharedSkillsEnabled(bot)).catch(
          (e: unknown) => console.warn('[bots] shared skills could not be linked', bot.id, e)
        )
      }
    },
    ...createBotModelFabricSessionWiring({
      botById,
      listBots: () => deps.store().getBots?.() ?? [],
      botOfRecord: personaBotOfRecord,
      readSettings: () => deps.store().getSettings?.(),
      listDepartments: deps.listDepartments,
      saveVerifiedArtifact: deps.saveVerifiedArtifact,
      loadVerifiedArtifact: deps.loadVerifiedArtifact
    }),
    ...(deps.readSessionActsForOwner
      ? { readSessionActsForOwner: deps.readSessionActsForOwner }
      : {}),
    readUiLanguage,
    listRegisteredWorkspaces,
    // Every session: a bot's own tools in its home, and the host's MCP servers where they're on.
    resolveSessionToolServers: async (record, launchDirectory, relays, spawnToken) => {
      const bot = homeBotOfRecord(record)
      if (record.provider === 'pelago-direct') {
        return mintPelagoDirectBotIdentityTools(bot, launchDirectory)
      }
      void (bot
        ? sessionBotIds.set(record.sessionId, bot.id)
        : sessionBotIds.delete(record.sessionId))
      const { tools, launched } = await sessionMcpLaunchTools(bot, record, launchDirectory, {
        relays,
        ...(spawnToken ? { spawnToken } : {}),
        isHostMcpEnabled: () => ztcBotHostMcpEnabled(homeBotOfRecord(record)?.hostMcpServers),
        getDisabledHostMcpIds: () => homeBotOfRecord(record)?.disabledHostMcpIds
      })
      void (launched
        ? launchedTools.set(record.sessionId, launched)
        : launchedTools.delete(record.sessionId))
      return tools
    },
    launchTools: {
      changed: async (id) => {
        const l = launchedTools.get(id)
        return Boolean(l && (await sessionLaunchToolsChanged(l, sessionHostMcpDelivered(id), liveDisabledHostMcpIds(id))))
      },
      outdated: (id) => {
        const l = launchedTools.get(id)
        return l !== undefined && sessionLaunchToolsOutdated(l)
      },
      hostChanges: async (id) => {
        const l = launchedTools.get(id)
        return l ? sessionHostMcpChanges(l, sessionHostMcpDelivered(id), liveDisabledHostMcpIds(id)) : new Map()
      }
    },
    prepareSessionLinkedSkills: async (record) => {
      const bot = homeBotOfRecord(record)
      return bot ? syncLinkedSkills(bot) : NO_LINKED_SKILLS
    },
    resolveSessionLinkedSkills: async (record) => {
      const bot = homeBotOfRecord(record)
      if (!bot) {
        return NO_LINKED_SKILLS
      }
      try {
        const linked = await syncLinkedSkills(bot)
        launchScans.set(record.sessionId, bot.skillProjects ?? null)
        void (LIVE_SKILLS_PROVIDERS.has(record.provider)
          ? liveSkills.add(record.sessionId)
          : liveSkills.delete(record.sessionId))
        return linked
      } catch (error) {
        console.warn('[bots] linked project skills could not be prepared', bot.id, error)
        launchScans.delete(record.sessionId)
        liveSkills.delete(record.sessionId)
        return NO_LINKED_SKILLS
      }
    },
    turnContext: {
      ...turnContext,
      mentions,
      handedOver: (sessionId, message) => {
        deps.work.handedOver(sessionId, message)
        turnContext.handedOver?.(sessionId, message)
      },
      turnEnded: (sessionId, turnId, readItems, writeNote, ended) => {
        deps.work.turnEnded(sessionId)
        deps.requestTurnEnded?.(sessionId, turnId, ended)
        turnContext.turnEnded?.(sessionId, turnId, readItems, writeNote)
      },
      turnReplied: deps.turnReplied
    },
    readOnlySession: (sessionId) =>
      deps.lookAround.botOfLook(sessionId) !== null
        ? 'look-around'
        : deps.lookAround.botOfTidyUp(sessionId) !== null
          ? 'reply-only'
          : null,
    quietTurnEnd: (sessionId, outcome, usageLimited) =>
      deps.lookAround.lookTurnIsQuiet(sessionId, outcome, usageLimited === true),
    isBotHome: (workspaceId) => lookup.byHome(workspaceId) !== null
  }
}
