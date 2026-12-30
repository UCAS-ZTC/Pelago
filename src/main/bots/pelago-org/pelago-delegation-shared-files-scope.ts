// Runtime read-scope resolver matching `read_file` for delegation shared reference files.
import type { Bot } from '../../../shared/bot-types'
import { resolveAntigravityConversationScratchDir } from '../../antigravity/antigravity-conversation-scratch'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { nativeChatScratchFolderFor } from '../../native-chat/conversation-files/native-chat-scratch-folder'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { loadedBotGroupHomeFolderIds } from '../bot-group-runtime'
import { botHomeFolder } from '../bot-home'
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
  const [departments, projects] = await Promise.all([
    runtime.pelagoOrg.listDepartments().catch(() => []),
    collectRuntimeRegisteredNonBotWorkspaces(runtime, {
      botGroupHomeFolderIds: loadedBotGroupHomeFolderIds(runtime)
    }).catch(() => [])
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
  return {
    launchDirectory,
    actsForOwner: true,
    readonlyAllowedDirs: [
      ...mergeUniqueAllowedDirs(
        mergeReadonlyAllowedDirs([], projects),
        shared.readonlyDirs,
        subordinateHomes,
        scratchDirs
      )
    ],
    subordinateHomes,
    writableAllowedDirs: [...shared.writableDirs],
    ...(scratchDirs.length > 0 ? { sessionTempDirs: scratchDirs } : {}),
    ...(readonlyAllowedFiles?.length ? { readonlyAllowedFiles } : {})
  }
}
