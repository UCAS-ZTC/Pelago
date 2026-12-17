// Per-turn live standing-instructions & skill-dir refresh for Pelago Direct sessions.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { toolFreeSession, type ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { botSessionPreamble } from '../bots/bot-preamble'
import { appendZtcTeamRoster } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'

export type DirectStandingInstructionsSnapshot = {
  standingInstructions: string | null
  readonlyAllowedDirs?: readonly string[]
}

export function resolveStandingInstructionsSnapshot(
  refreshed: DirectStandingInstructionsSnapshot | string | null,
  fallbackInstructions: string | null,
  fallbackDirs: readonly string[] | undefined
): { standingInstructions: string | null; readonlyAllowedDirs: readonly string[] | undefined } {
  if (typeof refreshed === 'string') {
    return { standingInstructions: refreshed, readonlyAllowedDirs: fallbackDirs }
  }
  if (refreshed && typeof refreshed === 'object') {
    return {
      standingInstructions: refreshed.standingInstructions,
      readonlyAllowedDirs: refreshed.readonlyAllowedDirs ?? fallbackDirs
    }
  }
  return { standingInstructions: fallbackInstructions, readonlyAllowedDirs: fallbackDirs }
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
  fallbackStandingInstructions: string | null
  fallbackReadonlyAllowedDirs?: readonly string[]
  sources: StructuredAgentLaunchSources
  listBots?: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  readUiLanguage?: () => string | undefined
  botsRoot?: string
}): Promise<DirectStandingInstructionsSnapshot> {
  const { record, launchDirectory, readOnlyMode, liveBot } = args
  if (!record) {
    return {
      standingInstructions: args.fallbackStandingInstructions,
      readonlyAllowedDirs: args.fallbackReadonlyAllowedDirs
    }
  }
  let skillsPrompt: string | null = null
  let readonlyAllowedDirs: readonly string[] = args.fallbackReadonlyAllowedDirs ?? []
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
          standingInstructions: refreshed ?? withSkills,
          readonlyAllowedDirs
        }
      }
    } catch {
      // Fall back safely to launch snapshot below.
    }
    return {
      standingInstructions: args.fallbackStandingInstructions,
      readonlyAllowedDirs
    }
  }

  if (args.sources.resolveInstructions) {
    try {
      const refreshed =
        (await args.sources.resolveInstructions(record, launchDirectory, skillsPrompt, true)) ??
        null
      return { standingInstructions: refreshed, readonlyAllowedDirs }
    } catch {
      return {
        standingInstructions: args.fallbackStandingInstructions,
        readonlyAllowedDirs
      }
    }
  }

  return {
    standingInstructions: skillsPrompt ?? args.fallbackStandingInstructions,
    readonlyAllowedDirs
  }
}
