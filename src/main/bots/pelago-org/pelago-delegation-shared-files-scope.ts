// Runtime read-scope resolver matching `read_file` for delegation shared reference files.
import type { Bot } from '../../../shared/bot-types'
import { resolveAntigravityConversationScratchDir } from '../../antigravity/antigravity-conversation-scratch'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { nativeChatScratchFolderFor } from '../../native-chat/conversation-files/native-chat-scratch-folder'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { loadedBotGroupHomeFolderIds } from '../bot-group-runtime'
import { botHomeFolder } from '../bot-home'
import {
  resolveRuntimeOwnerNamedPlaces,
  resolveRuntimeSessionExtraReadPlaces
} from '../owner-named-places/approved-external-read-places'
import { createRuntimeHandedDeliverableWorkResolver } from '../pelago-handed-deliverables'
import {
  collectRuntimeRegisteredNonBotWorkspaces,
  mergeReadonlyAllowedDirs
} from '../pelago-registered-workspaces'
import {
  mergeUniqueAllowedDirs,
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../pelago-shared-deliverables'
import type { IssuerSharedFileReadScope } from './pelago-delegation-shared-files'
import { subordinateWorkFolders } from './pelago-subordinate-work-folders'

/** Builds the exact read scope an issuer employee has in `read_file` (own home, shared zones, subordinates, projects, scratch). */
export async function resolveRuntimeIssuerSharedFileReadScope(
  runtime: OrcaRuntimeService,
  issuerBot: Bot,
  issuerSessionId?: string | null,
  readonlyAllowedFiles?: readonly string[]
): Promise<IssuerSharedFileReadScope> {
  const launchDirectory = botHomeFolder(issuerBot)
  const [departments, projects, extraPlaces, ownerNamedPlaces] = await Promise.all([
    runtime.pelagoOrg.listDepartments().catch(() => []),
    collectRuntimeRegisteredNonBotWorkspaces(runtime, {
      botGroupHomeFolderIds: loadedBotGroupHomeFolderIds(runtime)
    }).catch(() => []),
    issuerSessionId
      ? resolveRuntimeSessionExtraReadPlaces(runtime, issuerSessionId, { actsForOwner: true }).catch(
          () => ({ dirs: [], files: [] })
        )
      : Promise.resolve({ dirs: [], files: [] }),
    issuerSessionId
      ? resolveRuntimeOwnerNamedPlaces(runtime, issuerSessionId).catch(() => undefined)
      : Promise.resolve(undefined)
  ])
  const [zones, subordinateHomes] = await Promise.all([
    resolveSharedDeliverableZonesForBot({
      bot: issuerBot,
      actsForOwner: true,
      sessionId: issuerSessionId ?? undefined,
      departments,
      ensureDirs: false,
      resolveHandedWork: createRuntimeHandedDeliverableWorkResolver(runtime)
    }).catch(() => []),
    subordinateWorkFolders({
      manager: issuerBot,
      bots: runtime.bots.list(),
      departments
    }).catch(() => [])
  ])
  const shared = splitSharedDeliverableDirs(zones)
  const scratchDirs: string[] = []
  if (issuerSessionId) {
    const rec = getStructuredAgentSessionHost()?.deps.store.getRecord(issuerSessionId)
    const agyScratch = resolveAntigravityConversationScratchDir(rec, undefined)
    if (agyScratch) {
      scratchDirs.push(agyScratch)
    }
    try {
      scratchDirs.push(nativeChatScratchFolderFor(getProfileUserDataPath(), issuerSessionId))
    } catch {
      // No open profile path in isolated test runtimes.
    }
  }
  const mergedReadonlyFiles = [
    ...new Set([...(readonlyAllowedFiles ?? []), ...extraPlaces.files])
  ]
  return {
    launchDirectory,
    actsForOwner: true,
    readonlyAllowedDirs: [
      ...mergeUniqueAllowedDirs(
        mergeReadonlyAllowedDirs([], projects),
        shared.readonlyDirs,
        subordinateHomes,
        scratchDirs,
        extraPlaces.dirs
      )
    ],
    subordinateHomes,
    ...(ownerNamedPlaces ? { ownerNamedPlaces } : {}),
    writableAllowedDirs: [...shared.writableDirs],
    ...(scratchDirs.length > 0 ? { sessionTempDirs: scratchDirs } : {}),
    ...(mergedReadonlyFiles.length > 0 ? { readonlyAllowedFiles: mergedReadonlyFiles } : {})
  }
}
