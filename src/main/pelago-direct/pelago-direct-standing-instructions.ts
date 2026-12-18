// Per-turn live standing-instructions & skill-dir refresh for Pelago Direct sessions.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { toolFreeSession, type ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { botSessionPreamble } from '../bots/bot-preamble'
import {
  appendRegisteredWorkspacesSection,
  mergeReadonlyAllowedDirs,
  type RegisteredReadableWorkspace
} from '../bots/pelago-registered-workspaces'
import { appendZtcTeamRoster } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'

export type DirectStandingInstructionsSnapshot = {
  standingInstructions: string | null
  readonlyAllowedDirs?: readonly string[]
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
}

export function resolveStandingInstructionsSnapshot(
  refreshed: DirectStandingInstructionsSnapshot | string | null,
  fallbackInstructions: string | null,
  fallbackDirs: readonly string[] | undefined,
  fallbackWorkspaces?: readonly RegisteredReadableWorkspace[]
): {
  standingInstructions: string | null
  readonlyAllowedDirs: readonly string[] | undefined
  readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[] | undefined
} {
  if (typeof refreshed === 'string') {
    return {
      standingInstructions: refreshed,
      readonlyAllowedDirs: fallbackDirs,
      readonlyAllowedWorkspaces: fallbackWorkspaces
    }
  }
  if (refreshed && typeof refreshed === 'object') {
    return {
      standingInstructions: refreshed.standingInstructions,
      readonlyAllowedDirs: refreshed.readonlyAllowedDirs ?? fallbackDirs,
      readonlyAllowedWorkspaces: refreshed.readonlyAllowedWorkspaces ?? fallbackWorkspaces
    }
  }
  return {
    standingInstructions: fallbackInstructions,
    readonlyAllowedDirs: fallbackDirs,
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
  actsForOwner?: boolean
  fallbackStandingInstructions: string | null
  fallbackReadonlyAllowedDirs?: readonly string[]
  fallbackReadonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  sources: StructuredAgentLaunchSources
  listBots?: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  readUiLanguage?: () => string | undefined
  botsRoot?: string
}): Promise<DirectStandingInstructionsSnapshot> {
  const { record, launchDirectory, readOnlyMode, liveBot } = args
  if (!record) {
    return {
      standingInstructions: args.fallbackStandingInstructions,
      readonlyAllowedDirs: args.fallbackReadonlyAllowedDirs,
      readonlyAllowedWorkspaces: args.fallbackReadonlyAllowedWorkspaces
    }
  }
  let skillsPrompt: string | null = null
  let readonlyAllowedDirs: readonly string[] = args.fallbackReadonlyAllowedDirs ?? []
  let readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[] = []
  if (!toolFreeSession(readOnlyMode)) {
    try {
      const linked = args.sources.resolveLinkedSkills
        ? await args.sources.resolveLinkedSkills(record)
        : { root: null, projects: [] }
      const discovered = await discoverPelagoDirectSkills({
        launchDirectory,
        initialBot: liveBot,
        linkedProjects: linked.projects,
        botsRoot: args.botsRoot
      })
      skillsPrompt = discovered.skillsPrompt
      readonlyAllowedDirs = discovered.readonlyAllowedDirs
    } catch {
      // Keep prior readonlyAllowedDirs on transient filesystem error.
    }
    if (liveBot !== null && args.actsForOwner !== false && args.listRegisteredWorkspaces) {
      readonlyAllowedWorkspaces = await args
        .listRegisteredWorkspaces()
        .catch(() => args.fallbackReadonlyAllowedWorkspaces ?? [])
      readonlyAllowedDirs = mergeReadonlyAllowedDirs(readonlyAllowedDirs, readonlyAllowedWorkspaces)
    }
  } else {
    readonlyAllowedDirs = []
  }

  if (liveBot) {
    try {
      const basePreamble = await botSessionPreamble([liveBot], {
        sessionId: record.sessionId,
        workspaceId: record.location.workspaceId,
        launchDirectory,
        provider: record.provider
      })
      if (basePreamble !== null) {
        const withSkills = skillsPrompt ? `${basePreamble}\n\n${skillsPrompt}` : basePreamble
        const allBots = args.listBots?.() ?? [liveBot]
        const refreshed = await appendZtcTeamRoster(
          withSkills,
          liveBot,
          allBots,
          args.listDepartments,
          args.readUiLanguage?.()
        )
        return {
          standingInstructions: appendRegisteredWorkspacesSection(
            refreshed ?? withSkills,
            readonlyAllowedWorkspaces
          ),
          readonlyAllowedDirs,
          readonlyAllowedWorkspaces
        }
      }
    } catch {
      // Fall back safely to launch snapshot below.
    }
    return {
      standingInstructions: args.fallbackStandingInstructions,
      readonlyAllowedDirs,
      readonlyAllowedWorkspaces
    }
  }

  if (args.sources.resolveInstructions) {
    try {
      const refreshed =
        (await args.sources.resolveInstructions(record, launchDirectory, skillsPrompt, true)) ??
        null
      return { standingInstructions: refreshed, readonlyAllowedDirs, readonlyAllowedWorkspaces }
    } catch {
      return {
        standingInstructions: args.fallbackStandingInstructions,
        readonlyAllowedDirs,
        readonlyAllowedWorkspaces
      }
    }
  }

  return {
    standingInstructions: skillsPrompt ?? args.fallbackStandingInstructions,
    readonlyAllowedDirs,
    readonlyAllowedWorkspaces
  }
}
