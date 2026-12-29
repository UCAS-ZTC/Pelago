// Everything the rules ask about an employee's running turn: who it is, whom the turn acts for, which folders
// are theirs. Pelago Direct gathers this when its turn starts; for another engine it is gathered per request.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { loadedBotGroupHomeFolderIds } from '../bots/bot-group-runtime'
import { botOfSession, botOfSessionOrPersona } from '../bots/bot-session-tabs'
import { ownerActsInTurn } from '../bots/bot-turn-recorded'
import { subordinateWorkFolders } from '../bots/pelago-org/pelago-subordinate-work-folders'
import {
  collectRuntimeRegisteredNonBotWorkspaces,
  mergeReadonlyAllowedDirs
} from '../bots/pelago-registered-workspaces'
import {
  mergeUniqueAllowedDirs,
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../bots/pelago-shared-deliverables'
import { resolveAntigravityConversationScratchDir } from '../antigravity/antigravity-conversation-scratch'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { PelagoDirectCollabServices } from '../pelago-direct/pelago-direct-collab-types'
import { createDirectTurnVaultScopeResolver } from '../pelago-direct/pelago-direct-mcp-vault-scope'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { discoverPelagoDirectSkills } from '../pelago-direct/pelago-direct-skills'
import { canEmployeeReadAgentSession } from '../pelago-direct/pelago-direct-own-agent-read'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { normalizeDirectPermissionMode } from '../pelago-direct/pelago-direct-tool-policy'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export type EmployeeToolContextDeps = {
  runtime: OrcaRuntimeService
  collab: PelagoDirectCollabServices
  /** False when the conversation acts for somebody else, whoever wrote last. */
  readSessionActsForOwner: (sessionId: string) => boolean
}

export type EmployeeSession = {
  bot: Bot
  /** A workflow's step in a separate copy of the project, not in the employee's own folder. */
  isIsolatedStep: boolean
}

/** The employee a chat belongs to: their own chats, the tasks given to them, and the steps of a workflow. Null
 *  for a plain engineering chat, a code worker, and the runs that only read. */
export function employeeOfSession(
  runtime: OrcaRuntimeService,
  sessionId: string,
  options?: { allowLookAround?: boolean }
): EmployeeSession | null {
  if (!runtime.bots.enabled() || runtime.lookAround.botOfTidyUp(sessionId) !== null) {
    return null
  }
  const lookBotId = runtime.lookAround.botOfLook(sessionId)
  if (lookBotId !== null) {
    if (!options?.allowLookAround) {
      return null
    }
    const lookBot = runtime.bots.list().find((entry) => entry.id === lookBotId) ?? null
    return lookBot ? { bot: lookBot, isIsolatedStep: false } : null
  }
  const own = botOfSession(runtime.bots, sessionId)
  if (own) {
    return { bot: own, isIsolatedStep: false }
  }
  const step =
    runtime.pelagoPipelines?.isIsolatedWorktreeSession?.(sessionId) === true
      ? botOfSessionOrPersona(runtime.bots, sessionId)
      : null
  return step && { bot: step, isIsolatedStep: true }
}

type Folders = Required<
  Pick<DirectToolDispatchContext, 'readonlyAllowedDirs' | 'subordinateHomes' | 'writableAllowedDirs'>
>

async function foldersOf(
  runtime: OrcaRuntimeService,
  { bot, isIsolatedStep }: EmployeeSession,
  sessionId: string,
  launchDirectory: string
): Promise<Folders> {
  const skills = await discoverPelagoDirectSkills({
    launchDirectory,
    initialBot: bot,
    linkedProjects: []
  }).then(
    ({ readonlyAllowedDirs }) => readonlyAllowedDirs,
    () => []
  )
  if (isIsolatedStep) {
    return { readonlyAllowedDirs: skills, subordinateHomes: [], writableAllowedDirs: [] }
  }
  const [departments, projects] = await Promise.all([
    runtime.pelagoOrg.listDepartments().catch(() => []),
    collectRuntimeRegisteredNonBotWorkspaces(runtime, {
      botGroupHomeFolderIds: loadedBotGroupHomeFolderIds(runtime)
    }).catch(() => [])
  ])
  const [zones, subordinateHomes] = await Promise.all([
    resolveSharedDeliverableZonesForBot({ bot, actsForOwner: true, sessionId, departments }).catch(
      () => []
    ),
    subordinateWorkFolders({ manager: bot, bots: runtime.bots.list(), departments }).catch(() => [])
  ])
  const shared = splitSharedDeliverableDirs(zones)
  return {
    readonlyAllowedDirs: [
      ...mergeUniqueAllowedDirs(
        mergeReadonlyAllowedDirs(skills, projects),
        shared.readonlyDirs,
        subordinateHomes
      )
    ],
    subordinateHomes,
    writableAllowedDirs: [...shared.writableDirs]
  }
}

/** The folders an employee's read-only look-around run may read from. */
export async function employeeLookAroundReadScope(
  runtime: OrcaRuntimeService,
  sessionId: string,
  launchDirectory: string
) {
  const employee = employeeOfSession(runtime, sessionId, { allowLookAround: true })
  if (!employee) {
    return null
  }
  const folders = await foldersOf(runtime, employee, sessionId, launchDirectory)
  return { launchDirectory, actsForOwner: true as const, ...folders }
}

/** Whether this very turn acts for the owner, asked by its id: "the newest turn" may still be the one before. */
export async function turnActsForOwner(
  deps: EmployeeToolContextDeps,
  sessionId: string,
  turnId: string | null
): Promise<boolean> {
  return (
    turnId !== null &&
    deps.readSessionActsForOwner(sessionId) &&
    (await ownerActsInTurn(deps.runtime, sessionId, turnId))
  )
}

/** The rules' view of the turn. Call it only for a turn that acts for the owner. */
export async function employeeToolContext(
  deps: EmployeeToolContextDeps,
  employee: EmployeeSession,
  input: {
    sessionId: string
    providerSessionId?: string | null
    turnId?: string | null
    folder: string
    permission: AgentChatPermissionChoice
    signal: AbortSignal
    onNotice: NonNullable<DirectToolDispatchContext['emitApprovalWaitNotice']>
  }
): Promise<DirectToolDispatchContext> {
  const { runtime, collab } = deps
  const { bot, isIsolatedStep } = employee
  const readBot = (): Bot | null => runtime.bots.list().find((entry) => entry.id === bot.id) ?? null
  const sessionRecord = getStructuredAgentSessionHost()?.deps.store.getRecord(input.sessionId)
  const scratchDir = isIsolatedStep
    ? null
    : resolveAntigravityConversationScratchDir(sessionRecord, input.providerSessionId)
  const [folders, secrets, webAccessPolicy, governancePolicy] = await Promise.all([
    foldersOf(runtime, employee, input.sessionId, input.folder),
    collectActiveModelFabricVaultSecrets().catch(() => []),
    collab.readWebAccessPolicy?.(bot).catch(() => undefined),
    collab.readGovernancePolicy().catch(() => 'approval' as const)
  ])
  const authority = effectiveBotAuthority(bot, governancePolicy)
  return {
    sessionId: input.sessionId,
    ...(input.turnId ? { turnId: input.turnId } : {}),
    agent: bot.agent,
    botId: bot.id,
    initialBotId: isIsolatedStep ? null : bot.id,
    isBotHomeSession: !isIsolatedStep,
    hasBoundPersona: isIsolatedStep,
    isStructuredWorkerSession: isIsolatedStep,
    onOtherEngine: true,
    actsForOwner: true,
    allowAutonomousA2a: authority.manageSubordinates || authority.manageSharedHub,
    emitApprovalWaitNotice: input.onNotice,
    pelagoDirectCollab: collab,
    worktreeId: sessionRecord?.location.workspaceId ?? null,
    launchDirectory: input.folder,
    turnScope: AGENT_JOURNAL_THREAD_SCOPE,
    permissionMode: normalizeDirectPermissionMode(input.permission),
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set(),
    prompts: new PelagoDirectPromptRegistry(),
    // The engine writes its own rows; a question of Pelago Direct has no card here and is turned down.
    sink: {
      appendItem: () => {},
      tryAppendItem: () => ({ accepted: false, reason: 'closed' }),
      appendTombstone: () => {},
      publish: () => {}
    } as unknown as DirectToolDispatchContext['sink'],
    signal: input.signal,
    secrets,
    vaultProxyEnabled: true,
    resolveCallerVaultScope: createDirectTurnVaultScopeResolver({
      readBot,
      fallbackBot: bot,
      initialBotId: bot.id,
      isBotHomeSession: !isIsolatedStep,
      hasBoundPersona: isIsolatedStep,
      isStructuredWorkerSession: isIsolatedStep,
      personaUnavailable: false,
      readEffectiveActsForOwner: () => deps.readSessionActsForOwner(input.sessionId),
      listDepartments: () => runtime.pelagoOrg.listDepartments()
    }),
    ...(webAccessPolicy ? { webAccessPolicy } : {}),
    canReadOwnAgentSession: (targetSessionId) =>
      canEmployeeReadAgentSession(runtime, {
        callerSessionId: input.sessionId,
        callerBotId: bot.id,
        targetSessionId
      }),
    ...folders,
    ...(scratchDir
      ? {
          sessionTempDirs: [scratchDir],
          readonlyAllowedDirs: [...mergeUniqueAllowedDirs(folders.readonlyAllowedDirs, [scratchDir])]
        }
      : {})
  }
}
