// Per-turn live standing-instructions & skill-dir refresh for Pelago Direct sessions.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { toolFreeSession, type ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import { botSessionPreamble, resolveBotPromptOrgTier } from '../bots/bot-preamble'
import { resolveBotPromptCapabilities } from '../bots/bot-prompt-capabilities'
import {
  appendRegisteredWorkspacesSection,
  mergeReadonlyAllowedDirs,
  type RegisteredReadableWorkspace
} from '../bots/pelago-registered-workspaces'
import {
  appendSharedDeliverablesSection,
  mergeUniqueAllowedDirs,
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs,
  type SharedDeliverableZone
} from '../bots/pelago-shared-deliverables'
import {
  appendSubordinateWorkFoldersSection,
  subordinateWorkFolders
} from '../bots/pelago-org/pelago-subordinate-work-folders'
import { appendZtcTeamRoster } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'

export type DirectStandingInstructionsSnapshot = {
  standingInstructions: string | null
  readonlyAllowedDirs?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  subordinateHomes?: readonly string[]
  writableAllowedDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
}

export function resolveStandingInstructionsSnapshot(
  refreshed: DirectStandingInstructionsSnapshot | string | null,
  fallbackInstructions: string | null,
  fallbackDirs: readonly string[] | undefined,
  fallbackWorkspaces?: readonly RegisteredReadableWorkspace[],
  fallbackWritableDirs?: readonly string[]
): {
  standingInstructions: string | null
  readonlyAllowedDirs: readonly string[] | undefined
  readonlyAllowedFiles: readonly string[] | undefined
  writableAllowedDirs: readonly string[] | undefined
  externalWriteScope: ExternalWriteScope | undefined
  readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[] | undefined
} {
  if (typeof refreshed === 'string') {
    return {
      standingInstructions: refreshed,
      readonlyAllowedDirs: fallbackDirs,
      readonlyAllowedFiles: undefined,
      writableAllowedDirs: fallbackWritableDirs,
      externalWriteScope: undefined,
      readonlyAllowedWorkspaces: fallbackWorkspaces
    }
  }
  if (refreshed && typeof refreshed === 'object') {
    return {
      standingInstructions: refreshed.standingInstructions,
      readonlyAllowedDirs: refreshed.readonlyAllowedDirs ?? fallbackDirs,
      readonlyAllowedFiles: refreshed.readonlyAllowedFiles,
      writableAllowedDirs: refreshed.writableAllowedDirs ?? fallbackWritableDirs,
      externalWriteScope: refreshed.externalWriteScope,
      readonlyAllowedWorkspaces: refreshed.readonlyAllowedWorkspaces ?? fallbackWorkspaces
    }
  }
  return {
    standingInstructions: fallbackInstructions,
    readonlyAllowedDirs: fallbackDirs,
    readonlyAllowedFiles: undefined,
    writableAllowedDirs: fallbackWritableDirs,
    externalWriteScope: undefined,
    readonlyAllowedWorkspaces: fallbackWorkspaces
  }
}

/**
 * Rebuilds the live standing instructions snapshot on every Pelago Direct turn so edits to shared
 * brain rules/memory/topics, department charters/memory, channel purpose, org terminology, linked
 * skills, or vault exposure take effect permanently across Turn N, Turn N+1, and beyond — without
 * mutating `botTurnContext` turn-start baselines (`memoryAtStart` / `receiptAtStart`).
 */
export async function refreshDirectStandingInstructions(args: {
  sessionId: string
  record: AgentSessionRecord | null
  launchDirectory: string
  readOnlyMode: ReadOnlySessionMode | null
  liveBot: Bot | null
  isBotHomeSession?: boolean
  actsForOwner?: boolean
  fallbackStandingInstructions: string | null
  fallbackReadonlyAllowedDirs?: readonly string[]
  fallbackWritableAllowedDirs?: readonly string[]
  fallbackReadonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  sources: StructuredAgentLaunchSources
  listBots?: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  resolveSessionExtraReadPlaces?: (
    sessionId: string
  ) => Promise<{ dirs: string[]; files: string[]; writeScope?: ExternalWriteScope }>
  readUiLanguage?: () => string | undefined
  readCloudCompat?: () => boolean
  botsRoot?: string
}): Promise<DirectStandingInstructionsSnapshot> {
  const { record, launchDirectory, readOnlyMode, liveBot } = args
  const isBotHomeSession = args.isBotHomeSession ?? (liveBot !== null && !record?.personaBotId)
  if (!record) {
    return {
      standingInstructions: args.fallbackStandingInstructions,
      readonlyAllowedDirs: args.actsForOwner === true ? args.fallbackReadonlyAllowedDirs : [],
      writableAllowedDirs:
        isBotHomeSession && liveBot !== null && !liveBot.paused && args.actsForOwner === true
          ? args.fallbackWritableAllowedDirs
          : [],
      readonlyAllowedWorkspaces:
        isBotHomeSession && args.actsForOwner === true ? args.fallbackReadonlyAllowedWorkspaces : []
    }
  }
  const personaUnavailable =
    !isBotHomeSession && Boolean(record.personaBotId) && (liveBot === null || liveBot.paused)
  let skillsPrompt: string | null = null
  let readonlyAllowedDirs: readonly string[] = personaUnavailable
    ? []
    : (args.fallbackReadonlyAllowedDirs ?? [])
  let readonlyAllowedFiles: readonly string[] = []
  let externalWriteScope: ExternalWriteScope | undefined
  let writableAllowedDirs: readonly string[] = isBotHomeSession
    ? (args.fallbackWritableAllowedDirs ?? [])
    : []
  let readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[] = []
  let sharedZones: SharedDeliverableZone[] = []
  let subordinateHomes: string[] = []
  if (!toolFreeSession(readOnlyMode) && !personaUnavailable) {
    try {
      const linked = args.sources.resolveLinkedSkills
        ? await args.sources.resolveLinkedSkills(record)
        : { root: null, projects: [] }
      // Pass `liveBot` directly (including persona-bound / bot-spawned workers) so bot/worker sessions
      // honor `inheritSharedSkills` and NEVER inherit owner-private `~/.agents/skills` or `~/.claude/skills`.
      const discovered = await discoverPelagoDirectSkills({
        launchDirectory,
        initialBot: liveBot,
        linkedProjects: linked.projects,
        listDepartments: args.listDepartments,
        botsRoot: args.botsRoot
      })
      skillsPrompt = discovered.skillsPrompt
      readonlyAllowedDirs = discovered.readonlyAllowedDirs
    } catch {
      // Keep prior readonlyAllowedDirs on transient filesystem error.
    }
    if (isBotHomeSession && liveBot !== null && !liveBot.paused && args.actsForOwner === true) {
      if (args.listRegisteredWorkspaces) {
        readonlyAllowedWorkspaces = await args.listRegisteredWorkspaces().catch(() => [])
        readonlyAllowedDirs = mergeReadonlyAllowedDirs(readonlyAllowedDirs, readonlyAllowedWorkspaces)
      }
      const departments = args.listDepartments ? await args.listDepartments().catch(() => []) : []
      sharedZones = await resolveSharedDeliverableZonesForBot({
        bot: liveBot,
        actsForOwner: true,
        sessionId: args.sessionId,
        departments,
        botsRoot: args.botsRoot
      }).catch(() => [])
      const split = splitSharedDeliverableDirs(sharedZones)
      writableAllowedDirs = split.writableDirs
      subordinateHomes = await subordinateWorkFolders({
        manager: liveBot,
        bots: args.listBots?.() ?? [],
        departments,
        botsRoot: args.botsRoot
      }).catch(() => [])
      readonlyAllowedDirs = mergeUniqueAllowedDirs(
        readonlyAllowedDirs,
        split.readonlyDirs,
        subordinateHomes
      )
      // Owner-named & chat-approved places update runtime sandbox allowlists ONLY (never the cached prompt prefix).
      if (readOnlyMode === null && args.resolveSessionExtraReadPlaces) {
        const extra = await args
          .resolveSessionExtraReadPlaces(args.sessionId)
          .catch(() => ({ dirs: [], files: [] as string[], writeScope: undefined }))
        readonlyAllowedDirs = mergeUniqueAllowedDirs(readonlyAllowedDirs, extra.dirs)
        readonlyAllowedFiles = extra.files
        externalWriteScope = extra.writeScope
      }
    } else {
      writableAllowedDirs = []
    }
  } else {
    readonlyAllowedDirs = []
    writableAllowedDirs = []
  }

  if (isBotHomeSession && liveBot) {
    try {
      const allBots = args.listBots?.() ?? [liveBot]
      const departments = args.listDepartments ? await args.listDepartments().catch(() => []) : []
      const orgTier = resolveBotPromptOrgTier(liveBot, allBots, departments)
      const cloudCompat = args.readCloudCompat?.()
      const capabilities = await resolveBotPromptCapabilities({
        bot: liveBot,
        departments,
        cloudCompat,
        ...(args.listRegisteredWorkspaces ? { registeredWorkspaces: readonlyAllowedWorkspaces } : {}),
        ...(args.botsRoot ? { botsRoot: args.botsRoot } : {})
      }).catch(() => undefined)
      const basePreamble = await botSessionPreamble(
        [liveBot],
        {
          sessionId: record.sessionId,
          workspaceId: record.location.workspaceId,
          launchDirectory,
          provider: record.provider
        },
        undefined,
        undefined,
        {
          orgTier,
          ...(cloudCompat !== undefined ? { cloudCompat } : {}),
          ...(capabilities ? { capabilities } : {})
        }
      )
      if (basePreamble !== null) {
        const withSkills = skillsPrompt ? `${basePreamble}\n\n${skillsPrompt}` : basePreamble
        const refreshed = await appendZtcTeamRoster(
          withSkills,
          liveBot,
          allBots,
          args.listDepartments ? async () => departments : undefined,
          args.readUiLanguage?.(),
          'pelago-direct',
          args.actsForOwner === true && !liveBot.paused,
          ...(capabilities?.hasGitRepos !== undefined ? [capabilities.hasGitRepos] : [])
        )
        const withShared = appendSharedDeliverablesSection(
          appendSubordinateWorkFoldersSection(refreshed ?? withSkills, subordinateHomes),
          sharedZones
        )
        return {
          standingInstructions: appendRegisteredWorkspacesSection(
            withShared,
            readonlyAllowedWorkspaces
          ),
          readonlyAllowedDirs,
          readonlyAllowedFiles,
          subordinateHomes,
          writableAllowedDirs,
          ...(externalWriteScope ? { externalWriteScope } : {}),
          readonlyAllowedWorkspaces
        }
      }
    } catch {
      // Fall back safely to launch snapshot below.
    }
    return {
      standingInstructions: args.fallbackStandingInstructions,
      readonlyAllowedDirs,
      readonlyAllowedFiles,
      subordinateHomes,
      writableAllowedDirs,
      ...(externalWriteScope ? { externalWriteScope } : {}),
      readonlyAllowedWorkspaces
    }
  }

  if (args.sources.resolveInstructions) {
    try {
      const refreshed =
        (await args.sources.resolveInstructions(record, launchDirectory, skillsPrompt, true)) ??
        null
      return {
        standingInstructions: refreshed,
        readonlyAllowedDirs,
        writableAllowedDirs: [],
        readonlyAllowedWorkspaces
      }
    } catch {
      return {
        standingInstructions: args.fallbackStandingInstructions,
        readonlyAllowedDirs,
        writableAllowedDirs: [],
        readonlyAllowedWorkspaces
      }
    }
  }

  return {
    standingInstructions: skillsPrompt ?? args.fallbackStandingInstructions,
    readonlyAllowedDirs,
    writableAllowedDirs: [],
    readonlyAllowedWorkspaces
  }
}
