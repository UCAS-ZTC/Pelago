// Session instruction assembly for bot-home and IDE-persona sessions, extracted from bot-structured-session-wiring.ts.
import { writingForChat } from '../pelago-tools/entrance/tool-entrance-chats'
import { toolEntranceSection } from '../pelago-tools/entrance/tool-entrance-instructions'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { TurnEndedVerdict } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import type { SessionPartyReader } from '../runtime/orchestration/addressing/session-party-reader'
import type { BotTurnNoteRead } from './bot-active-work'
import type { BotController } from './bot-controller'
import type { BotLookAroundStore } from './bot-look-around-store'
import type { createBotModelFabricSessionWiring } from './bot-model-fabric-wiring'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotChatJournal } from './bot-turn-rows'
import type { BotWorkRecord } from './bot-work-record'
import type { ExternalWriteScope } from './owner-named-places/owner-named-write-policy'
import type { KnownPairedBotRoster } from './paired-bot-rosters'
import { buildPelagoEmployeeIdePersona } from './pelago-employee-ide-persona'
import { botSessionAgent, resolveBotPromptOrgTier } from './bot-preamble'
import { resolveBotPromptCapabilities } from './bot-prompt-capabilities'
import {
  appendRegisteredWorkspacesSection,
  type RegisteredReadableWorkspace
} from './pelago-registered-workspaces'
import {
  appendSharedDeliverablesSection,
  resolveSharedDeliverableZonesForBot
} from './pelago-shared-deliverables'
import { botSessionInstructions } from './bot-session-instructions'
import type { BotTurnContext } from './bot-turn-context'
import { companySkillsOf } from './ztc-shared/ztc-company-skills'
import { borrowSkillsSection } from './ztc-shared/ztc-company-skills-turn-context'
import { appendZtcTeamRoster } from './ztc-shared/ztc-shared-defaults-and-skills'

export type BotStructuredSessionWiringDeps = {
  store: () => {
    getBots?: () => readonly Bot[]
    getRepos: () => readonly Repo[]
    getFolderWorkspaces?: () => readonly FolderWorkspace[]
    getProjectGroups?: () => readonly ProjectGroup[]
    getSettings?: () => {
      pelagoDefaultModelFabric?: ModelFabricSelectionRef | null
      pelagoCloudCompatEnabled?: boolean
      uiLanguage?: string
    }
  }
  bots: Pick<BotController, 'endFirstRun' | 'memory'>
  chats: BotChatJournal
  work: Pick<BotWorkRecord, 'turnNote' | 'handedOver' | 'turnEnded'>
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp' | 'lookTurnIsQuiet' | 'update'>
  requestTurnEnded?: (sessionId: string, turnId: string, ended?: TurnEndedVerdict) => void
  turnReplied: (sessionId: string, turnId: string) => void
  botsAtInstall?: readonly Bot[]
  recentChats?: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  unansweredQuestionNote?: BotTurnNoteRead
  botChats?: (bot: Bot, sessionId: string) => Promise<readonly BotChatRow[]>
  pairedBotRosters?: (servers: ReadonlySet<string>) => Promise<readonly KnownPairedBotRoster[]>
  clientName?: (installationId: string) => string | null
  scrubToolSecrets?: (bot: Bot) => Promise<void>
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  resolveSessionExtraReadPlaces?: (
    sessionId: string
  ) => Promise<{ dirs: string[]; files: string[]; writeScope?: ExternalWriteScope }>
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
  readSessionActsForOwner?: (sessionId: string) => boolean
  /** True when a session belongs to any bot chat, group member, structured worker, or pipeline session. */
  isSessionBotOwned?: (sessionId: string) => boolean
  /** Durable orchestration DB accessor for verifying persisted structured coding workers across restarts. */
  getOrchestrationDb?: () =>
    | (Partial<Pick<SessionPartyReader, 'getWorkerTerminalResourceByProcessIncarnation'>> &
        Pick<SessionPartyReader, 'hasRecordedStructuredWorkerSession'>)
    | null
}

export type BotStructuredSessionWiringResult = Required<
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
    | 'isBotSession'
  >
> &
  ReturnType<typeof createBotModelFabricSessionWiring> &
  Pick<
    StructuredAgentSessionRuntimeDeps,
    | 'readSessionActsForOwner'
    | 'readUiLanguage'
    | 'readCloudCompat'
    | 'listRegisteredWorkspaces'
    | 'resolveSessionExtraReadPlaces'
    | 'resolveSessionWebAccessPolicy'
  >

export const resolveWiredBotSessionInstructions = (
  args: WiredBotSessionInstructionsInput
): Promise<string | null> =>
  // Its tools were given before: the words below follow what this chat got, not the company's switch.
  writingForChat(args.record.sessionId, () => composeBotSessionInstructions(args))

type WiredBotSessionInstructionsInput = {
  record: AgentSessionRecord
  launchDirectory: string
  linkedSkills: string | null
  eachStart: boolean
  homeBot: Bot | null
  personaBot: Bot | null
  allBots: readonly Bot[]
  turnContext: BotTurnContext
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listRegisteredWorkspaces: () => Promise<readonly RegisteredReadableWorkspace[]>
  listRepos?: () => readonly Repo[]
  readUiLanguage: () => string | undefined
  readCloudCompat?: () => boolean
  readSessionActsForOwner?: (sessionId: string) => boolean
}

async function composeBotSessionInstructions(
  args: WiredBotSessionInstructionsInput
): Promise<string | null> {
  const {
    record,
    launchDirectory,
    linkedSkills,
    eachStart,
    homeBot,
    personaBot,
    allBots,
    turnContext,
    listDepartments,
    listRegisteredWorkspaces,
    listRepos,
    readUiLanguage,
    readCloudCompat,
    readSessionActsForOwner
  } = args
  if (!homeBot) {
    if (!personaBot) {
      return linkedSkills?.trim() ? linkedSkills : null
    }
    const departments = listDepartments ? await listDepartments().catch(() => []) : []
    return buildPelagoEmployeeIdePersona({
      bot: personaBot,
      departments,
      linkedSkills
    })
  }
  const departments = listDepartments ? await listDepartments().catch(() => []) : []
  const orgTier = resolveBotPromptOrgTier(homeBot, allBots, departments)
  const cloudCompat = readCloudCompat?.()
  const repos = listRepos ? listRepos() : undefined
  const capabilities = await resolveBotPromptCapabilities({
    bot: homeBot,
    departments,
    cloudCompat,
    ...(repos !== undefined ? { repos } : {})
  }).catch(() => undefined)
  const base = await botSessionInstructions(
    turnContext,
    [homeBot],
    { ...record, instructionsEachStart: eachStart },
    launchDirectory,
    linkedSkills,
    undefined,
    orgTier,
    cloudCompat,
    capabilities
  )
  const agent = botSessionAgent(homeBot.agent, record.provider)
  // Pelago Direct's own list of skills says it already.
  const borrow =
    base && agent !== 'pelago-direct'
      ? await companySkillsOf(homeBot, async () => departments).then(
          (skills) => borrowSkillsSection(skills, agent),
          () => null
        )
      : null
  const withRoster = await appendZtcTeamRoster(
    borrow ? `${base}\n\n${borrow}` : base,
    homeBot,
    allBots,
    listDepartments ? async () => departments : undefined,
    readUiLanguage(),
    agent,
    true,
    capabilities?.hasGitRepos
  )
  if (!withRoster || !readSessionActsForOwner?.(record.sessionId)) {
    return withRoster
  }
  const sharedZones = await resolveSharedDeliverableZonesForBot({
    bot: homeBot,
    actsForOwner: true,
    sessionId: record.sessionId,
    departments
  }).catch(() => [])
  const withShared = [
    appendSharedDeliverablesSection(withRoster, sharedZones),
    await toolEntranceSection(record.provider, record.sessionId)
  ]
    .filter(Boolean)
    .join('\n\n')
  return appendRegisteredWorkspacesSection(
    withShared,
    await listRegisteredWorkspaces().catch(() => [])
  )
}
