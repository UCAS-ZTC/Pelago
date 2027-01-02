// A host's structured-session wiring for bots: preambles, own tools, the turn context, and look-around turns.
import { toolServersOpened } from './pelago-company-tools/pelago-company-tool-watch'
import type { Bot } from '../../shared/bot-types'
import { createBotModelFabricSessionWiring } from './bot-model-fabric-wiring'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { botHomeFolder, localBotHomeFilesystem } from './bot-home'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import {
  sessionHostMcpChanges,
  sessionLaunchToolsChanged,
  sessionLaunchToolsOutdated,
  sessionMcpLaunchTools,
  type SessionLaunchedTools
} from '../mcp-servers/session-mcp-launch'
import { setToolCallerDirectory } from '../mcp-servers/tool-caller-scope'
import { sessionHostMcpDelivered } from '../mcp-servers/session-host-mcp-delivery'
import { createBotTurnContext } from './bot-turn-context'
import { withZtcSharedTurnContext } from './ztc-shared/ztc-shared-turn-context'
import { linkCompanySkills } from './ztc-shared/ztc-company-skills'
import { withCompanySkillsTurnContext } from './ztc-shared/ztc-company-skills-turn-context'
import { withDepartmentNotesTurnContext } from './ztc-shared/ztc-department-notes-turn-context'
import { readZtcSharedDefaults } from './ztc-shared/ztc-shared-defaults-and-skills'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { resolveBotFirstRunRules } from './bot-preamble'
import { isPelagoCloudCompatEnabled } from '../startup/cloud-startup/pelago-cloud-compat-gate'
import { linkBotOwnSkills } from './bot-own-skills'
import { dismissForgottenSuggestions } from './bot-suggestion-forget'
import {
  resolveWiredBotSessionInstructions,
  type BotStructuredSessionWiringDeps,
  type BotStructuredSessionWiringResult
} from './bot-structured-session-instructions'
import { createBotSessionMentions } from './bot-session-mentions'
import {
  botLinkedSkillsFolder,
  linkedSkillListing,
  linkedSkillProjects
} from './bot-skill-projects'
import {
  linkedSkillsSection,
  type LinkedSkills
} from '../native-chat/native-chat-skill-roots'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { mintPelagoDirectBotIdentityTools } from '../pelago-direct/pelago-direct-bot-token'
import { createStoreRegisteredWorkspacesLister } from './pelago-registered-workspaces'
import { isQuietAutomationRunSession } from './bot-quiet-automation-runs'
import { chatToolsBesideList, toolEntrance, toolNewsForChat } from '../pelago-tools/entrance/tool-entrance-runtime'
import { withToolEntranceTurnContext } from '../pelago-tools/entrance/tool-entrance-turn-context'
import {
  createBotLinkedSkillsResolvers,
  isBotOwnedStructuredSession
} from './bot-structured-session-wiring-helpers'

/** A bot as the session host's wiring sees it. */
export type WiredBot = Bot

export function botStructuredSessionWiring(
  deps: BotStructuredSessionWiringDeps
): BotStructuredSessionWiringResult {
  const lookup = createBotLookupIndex(() => deps.store().getBots?.() ?? [])
  const botById = (botId: string): Bot | undefined => lookup.byId(botId)
  setToolCallerDirectory({
    botById,
    ...(deps.listDepartments ? { listDepartments: deps.listDepartments } : {})
  })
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
  const readCloudCompat = (): boolean => isPelagoCloudCompatEnabled(deps.store().getSettings?.())
  const listRegisteredWorkspaces =
    deps.listRegisteredWorkspaces ?? createStoreRegisteredWorkspacesLister(deps.store)
  const sharedTurnContext = withZtcSharedTurnContext(
    createBotTurnContext(
      localBotHomeFilesystem,
      {
        rules: (botId, sessionId, soul) =>
          inFirstRun(botId, sessionId)
            ? resolveBotFirstRunRules(botById(botId), soul, readUiLanguage())
            : null,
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
  const skillsTurnContext = withCompanySkillsTurnContext(sharedTurnContext, botById, deps.listDepartments)
  const notesTurnContext = withDepartmentNotesTurnContext(skillsTurnContext, botById, deps.listDepartments)
  const turnContext = withToolEntranceTurnContext(notesTurnContext, {
    news: toolNewsForChat,
    toolsBesideList: chatToolsBesideList
  })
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
  const sessionBotIds = new BoundedMap<string, string>({ maxEntries: 2_000 })
  /** Whose chat each launched session is, for every engine; `sessionBotIds` leaves out Pelago Direct. */
  const chatBotIds = new BoundedMap<string, string>({ maxEntries: 2_000 })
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
    resolveSessionInstructions: (record, launchDirectory, linkedSkills, eachStart) =>
      resolveWiredBotSessionInstructions({
        record,
        launchDirectory,
        linkedSkills,
        eachStart,
        homeBot: homeBotOfRecord(record),
        personaBot: personaBotOfRecord(record),
        allBots: deps.store().getBots?.() ?? [],
        turnContext: {
          ...turnContext,
          launched: (sessionId, botId, ...rest) => {
            chatBotIds.set(sessionId, botId)
            turnContext.launched(sessionId, botId, ...rest, record.provider)
          }
        },
        listDepartments: deps.listDepartments,
        listRegisteredWorkspaces,
        listRepos: () => deps.store().getRepos(),
        readUiLanguage,
        readCloudCompat,
        readSessionActsForOwner: deps.readSessionActsForOwner
      }),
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
        await linkCompanySkills(bot, deps.listDepartments).catch((e: unknown) =>
          console.warn('[bots] shared skills could not be linked', bot.id, e)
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
    resolveSessionWebAccessPolicy: async (record) => {
      const bot = homeBotOfRecord(record)
      if (!bot) {
        return null
      }
      return readZtcSharedDefaults()
        .then((defaults) => resolveEffectiveWebAccessPolicy(defaults, bot))
        .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
    },
    readUiLanguage,
    readCloudCompat,
    listRegisteredWorkspaces,
    ...(deps.resolveSessionExtraReadPlaces
      ? { resolveSessionExtraReadPlaces: deps.resolveSessionExtraReadPlaces }
      : {}),
    // Every session: a bot's own tools in its home, and the host's MCP servers where they're on.
    resolveSessionToolServers: async (record, launchDirectory, relays, spawnToken) => {
      const bot = homeBotOfRecord(record)
      if (record.provider === 'pelago-direct') {
        launchedTools.delete(record.sessionId)
        sessionBotIds.delete(record.sessionId)
        return mintPelagoDirectBotIdentityTools(bot, launchDirectory)
      }
      void (bot
        ? sessionBotIds.set(record.sessionId, bot.id)
        : sessionBotIds.delete(record.sessionId))
      const { tools, launched } = await sessionMcpLaunchTools(bot, record, launchDirectory, {
        relays,
        ...(spawnToken ? { spawnToken } : {}),
        isHostMcpEnabled: () => ztcBotHostMcpEnabled(homeBotOfRecord(record)?.hostMcpServers),
        getDisabledHostMcpIds: () => homeBotOfRecord(record)?.disabledHostMcpIds,
        entrancePath: async (chat) => (await toolEntrance()?.pathFor(chat)) ?? null
      })
      void (launched
        ? launchedTools.set(record.sessionId, launched)
        : launchedTools.delete(record.sessionId))
      toolServersOpened(Object.keys(launched?.host?.digests ?? {}))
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
    ...createBotLinkedSkillsResolvers({
      homeBotOfRecord,
      syncLinkedSkills,
      launchScans,
      liveSkills
    }),
    turnContext: {
      ...turnContext,
      mentions,
      handedOver: (sessionId, message) => {
        deps.work.handedOver(sessionId, message)
        turnContext.handedOver?.(sessionId, message)
        const botId = chatBotIds.get(sessionId)
        if (botId) {
          dismissForgottenSuggestions(deps.lookAround, botId, message, Date.now())
        }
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
      deps.lookAround.lookTurnIsQuiet(sessionId, outcome, usageLimited === true) ||
      isQuietAutomationRunSession(sessionId),
    isBotHome: (workspaceId) => lookup.byHome(workspaceId) !== null,
    isBotSession: (record) =>
      isBotOwnedStructuredSession(record, deps, (workspaceId) => lookup.byHome(workspaceId) !== null)
  }
}
