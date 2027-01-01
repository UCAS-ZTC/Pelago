// Everything the rules ask about an employee's running turn: who it is, whom the turn acts for, which folders
// are theirs. Pelago Direct gathers this when its turn starts; for another engine it is gathered per request.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { resolveExtractBudgetGuard } from '../bots/pelago-model-routing/pelago-extract-budget-guard'
import { loadedBotGroupHomeFolderIds } from '../bots/bot-group-runtime'
import { botOfSession, botOfSessionOrPersona } from '../bots/bot-session-tabs'
import { ownerActsInTurn } from '../bots/bot-turn-recorded'
import { resolveRuntimeSessionExtraReadPlaces } from '../bots/owner-named-places/approved-external-read-places'
import { subordinateWorkFolders } from '../bots/pelago-org/pelago-subordinate-work-folders'
import {
  collectRuntimeRegisteredNonBotWorkspaces,
  mergeReadonlyAllowedDirs
} from '../bots/pelago-registered-workspaces'
import { createRuntimeHandedDeliverableWorkResolver } from '../bots/pelago-handed-deliverables'
import {
  mergeUniqueAllowedDirs,
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../bots/pelago-shared-deliverables'
import {
  resolveAntigravityConversationScratchDir,
  resolveAntigravityConversationStepsDir
} from '../antigravity/antigravity-conversation-scratch'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { nativeChatScratchFolderFor } from '../native-chat/conversation-files/native-chat-scratch-folder'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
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
  Pick<
    DirectToolDispatchContext,
    | 'readonlyAllowedDirs'
    | 'registeredProjectDirs'
    | 'readonlyAllowedFiles'
    | 'subordinateHomes'
    | 'writableAllowedDirs'
  >
> &
  Pick<DirectToolDispatchContext, 'externalWriteScope'>

async function foldersOf(
  runtime: OrcaRuntimeService,
  { bot, isIsolatedStep }: EmployeeSession,
  sessionId: string,
  launchDirectory: string,
  actsForOwner: boolean,
  includeSessionExtraPlaces = true
): Promise<Folders> {
  const skills = await discoverPelagoDirectSkills({
    launchDirectory,
    initialBot: bot,
    linkedProjects: []
  }).then(
    ({ readonlyAllowedDirs }) => readonlyAllowedDirs,
    () => []
  )
  if (isIsolatedStep || !actsForOwner) {
    return {
      readonlyAllowedDirs: skills,
      registeredProjectDirs: [],
      readonlyAllowedFiles: [],
      subordinateHomes: [],
      writableAllowedDirs: []
    }
  }
  const [departments, projects, extraPlaces] = await Promise.all([
    runtime.pelagoOrg.listDepartments().catch(() => []),
    collectRuntimeRegisteredNonBotWorkspaces(runtime, {
      botGroupHomeFolderIds: loadedBotGroupHomeFolderIds(runtime)
    }).catch(() => []),
    includeSessionExtraPlaces
      ? resolveRuntimeSessionExtraReadPlaces(runtime, sessionId, { actsForOwner: true }).catch(
          () => ({ dirs: [], files: [], writeScope: undefined })
        )
      : Promise.resolve({ dirs: [], files: [], writeScope: undefined })
  ])
  const [zones, subordinateHomes] = await Promise.all([
    resolveSharedDeliverableZonesForBot({
      bot,
      actsForOwner: true,
      sessionId,
      departments,
      resolveHandedWork: createRuntimeHandedDeliverableWorkResolver(runtime)
    }).catch(() => []),
    subordinateWorkFolders({ manager: bot, bots: runtime.bots.list(), departments }).catch(() => [])
  ])
  const shared = splitSharedDeliverableDirs(zones)
  return {
    readonlyAllowedDirs: [
      ...mergeUniqueAllowedDirs(
        mergeReadonlyAllowedDirs(skills, projects),
        shared.readonlyDirs,
        subordinateHomes,
        extraPlaces.dirs
      )
    ],
    registeredProjectDirs: includeSessionExtraPlaces ? projects.map((p) => p.rootPath) : [],
    readonlyAllowedFiles: extraPlaces.files,
    subordinateHomes,
    writableAllowedDirs: [...shared.writableDirs],
    ...(extraPlaces.writeScope ? { externalWriteScope: extraPlaces.writeScope } : {})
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
  const folders = await foldersOf(runtime, employee, sessionId, launchDirectory, true, false)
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

/** Null where no profile is open yet: then the chat has no such folder either. */
function chatScratchDir(sessionId: string): string | null {
  try {
    return nativeChatScratchFolderFor(getProfileUserDataPath(), sessionId)
  } catch {
    return null
  }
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
    interactionMode?: 'default' | 'plan' | 'ask'
    actsForOwner?: boolean
    readOnlyMode?: ReadOnlySessionMode | null
    attachVisionOcr?: boolean
    signal: AbortSignal
    onNotice: NonNullable<DirectToolDispatchContext['emitApprovalWaitNotice']>
  }
): Promise<DirectToolDispatchContext> {
  const { runtime, collab } = deps
  const { bot, isIsolatedStep } = employee
  const actsForOwner = input.actsForOwner ?? true
  const readOnlyMode = input.readOnlyMode ?? null
  const readBot = (): Bot | null => runtime.bots.list().find((entry) => entry.id === bot.id) ?? null
  const sessionRecord = getStructuredAgentSessionHost()?.deps.store.getRecord(input.sessionId)
  // Folders of this one chat: the engine's own scratch, and the one Pelago names to every chat for its pictures.
  const scratchDirs =
    isIsolatedStep || !actsForOwner
      ? []
      : [
          resolveAntigravityConversationScratchDir(sessionRecord, input.providerSessionId),
          resolveAntigravityConversationStepsDir(sessionRecord, input.providerSessionId),
          chatScratchDir(input.sessionId)
        ].filter((dir) => dir !== null)
  const needsVisionOcr = input.attachVisionOcr === true && actsForOwner && readOnlyMode === null
  const [folders, secrets, webAccessPolicy, governancePolicy, ocrGuard] = await Promise.all([
    foldersOf(runtime, employee, input.sessionId, input.folder, actsForOwner, readOnlyMode === null),
    collectActiveModelFabricVaultSecrets().catch(() => []),
    collab.readWebAccessPolicy?.(bot).catch(() => undefined),
    collab.readGovernancePolicy().catch(() => 'approval' as const),
    needsVisionOcr ? resolveExtractBudgetGuard(runtime, bot).catch(() => null) : Promise.resolve(null)
  ])
  let modelFabricService: DirectToolDispatchContext['modelFabricService']
  if (needsVisionOcr) {
    try {
      const svc = getHostModelFabricService()
      svc.setBotResolver((botId) => runtime.bots.list().find((entry) => entry.id === botId))
      modelFabricService = svc
    } catch {
      modelFabricService = undefined
    }
  }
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
    platform: process.platform,
    actsForOwner,
    allowAutonomousA2a: actsForOwner && (authority.manageSubordinates || authority.manageSharedHub),
    emitApprovalWaitNotice: input.onNotice,
    pelagoDirectCollab: collab,
    worktreeId: sessionRecord?.location.workspaceId ?? null,
    launchDirectory: input.folder,
    turnScope: AGENT_JOURNAL_THREAD_SCOPE,
    permissionMode: normalizeDirectPermissionMode(input.permission),
    interactionMode: input.interactionMode ?? 'default',
    readOnlyMode,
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
    vaultProxyEnabled: actsForOwner && readOnlyMode === null,
    ...(modelFabricService ? { modelFabricService } : {}),
    ...(ocrGuard?.allowedTiers ? { allowedTiers: ocrGuard.allowedTiers } : {}),
    ...(ocrGuard?.checkBudgetHardLocked ? { checkBudgetHardLocked: ocrGuard.checkBudgetHardLocked } : {}),
    resolveCallerVaultScope: createDirectTurnVaultScopeResolver({
      readBot,
      fallbackBot: bot,
      initialBotId: bot.id,
      isBotHomeSession: !isIsolatedStep,
      hasBoundPersona: isIsolatedStep,
      isStructuredWorkerSession: isIsolatedStep,
      personaUnavailable: false,
      readEffectiveActsForOwner: () => actsForOwner && deps.readSessionActsForOwner(input.sessionId),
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
    ...(scratchDirs.length > 0
      ? {
          sessionTempDirs: scratchDirs,
          // A result too long for the answer is kept where the employee may look into it with any program.
          overflowBaseDir: chatScratchDir(input.sessionId) ?? undefined,
          readonlyAllowedDirs: [...mergeUniqueAllowedDirs(folders.readonlyAllowedDirs, scratchDirs)]
        }
      : {})
  }
}
