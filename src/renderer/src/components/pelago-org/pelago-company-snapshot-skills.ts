// Owner-only RPC client wrappers for `_shared/skills/*` sync and bounded host bot/SOUL snapshot reads.
import type { Bot } from '../../../../shared/bot-types'
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode,
  PelagoSnapshotSharedSkillFile
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { readBotHomeFile } from '@/components/settings/bots/bot-home-files'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const MAX_BOT_SOUL_EXPORT_CHARS = 50_000
const MAX_BOT_MEMORY_EXPORT_CHARS = 50_000

type SharedSkillsExportResponse = {
  files?: PelagoSnapshotSharedSkillFile[]
  truncatedCount?: number
}
type SharedSkillsImportResponse = { filesApplied?: number; skillsTouched?: string[] }

export async function mapBoundedSnapshotReads<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length })
  for (let start = 0; start < items.length; start += limit) {
    const slice = items.slice(start, start + limit)
    const batch = await Promise.all(slice.map(mapper))
    for (let offset = 0; offset < batch.length; offset += 1) {
      results[start + offset] = batch[offset]!
    }
  }
  return results
}

async function readBotHomeTextForSnapshot(
  bot: Bot,
  target: PelagoOrgRpcTarget,
  relativePath: 'SOUL.md' | 'MEMORY.md',
  maxChars: number
): Promise<string | undefined> {
  if (!bot.folderWorkspaceId) {
    return undefined
  }
  try {
    let raw: string
    if (target.kind === 'environment') {
      const read = await readRuntimeFileContent({
        target,
        worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
        filePath: relativePath,
        relativePath
      })
      if (read.isBinary) {
        return undefined
      }
      raw = read.content
    } else {
      const hostId = getRuntimeTargetHostId(target)
      const folderPath = selectFolderWorkspaceOnHost(
        useAppStore.getState(),
        bot.folderWorkspaceId,
        hostId
      )?.folderPath
      if (!folderPath) {
        return undefined
      }
      raw = await readBotHomeFile(
        { bot: { hostId, folderWorkspaceId: bot.folderWorkspaceId }, folderPath },
        relativePath
      )
    }
    if (raw.trim().length === 0) {
      return undefined
    }
    if (relativePath === 'MEMORY.md' && parseBotMemoryFacts(raw).length === 0) {
      return undefined
    }
    return sliceAtCodeUnitLimit(raw, maxChars)
  } catch {
    return undefined
  }
}

export function readBotSoulForSnapshot(
  bot: Bot,
  target: PelagoOrgRpcTarget
): Promise<string | undefined> {
  return readBotHomeTextForSnapshot(bot, target, 'SOUL.md', MAX_BOT_SOUL_EXPORT_CHARS)
}

export function readBotMemoryForSnapshot(
  bot: Bot,
  target: PelagoOrgRpcTarget
): Promise<string | undefined> {
  return readBotHomeTextForSnapshot(bot, target, 'MEMORY.md', MAX_BOT_MEMORY_EXPORT_CHARS)
}

export async function exportSnapshotSharedSkills(target: PelagoOrgRpcTarget): Promise<{
  sharedSkills: PelagoSnapshotSharedSkillFile[] | undefined
  truncatedSkillsCount: number
}> {
  const res = await callRuntimeRpc<SharedSkillsExportResponse>(
    target,
    'bots.shared.skills.export',
    {}
  ).catch((err: unknown) => {
    if (isLegacySnapshotRpcError(err)) {
      return null
    }
    throw err
  })
  const files = Array.isArray(res?.files) ? res.files : []
  return {
    sharedSkills: files.length > 0 ? files : undefined,
    truncatedSkillsCount: typeof res?.truncatedCount === 'number' ? res.truncatedCount : 0
  }
}

export async function importSnapshotSharedSkills(
  incoming: PelagoCompanySnapshot,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget
): Promise<number> {
  const files = incoming.sharedSkills ?? []
  if (files.length === 0) {
    return 0
  }
  const res = await callRuntimeRpc<SharedSkillsImportResponse>(
    target,
    'bots.shared.skills.import',
    { mode, files }
  ).catch((err: unknown) => {
    if (isLegacySnapshotRpcError(err)) {
      return null
    }
    throw err
  })
  return typeof res?.filesApplied === 'number' ? res.filesApplied : 0
}
