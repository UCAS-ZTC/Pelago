// Host runtime adapters for shell-gate CWD roots, scoped memory sinks, and structured turn decoding.
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { botMemoryDate } from '../../../shared/bot-memory-lines'
import { quickAddBotMemoryChange } from '../../../shared/bot-memory-quick-add'
import { isPathInsideOrEqual } from '../../../shared/file-access/cross-platform-path'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoPipelineRun,
  PelagoPipelineTriggerKind
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { ZTC_SHARED_FOLDER_NAME } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { isInsideRealRoot } from './pelago-pipeline-folder-diff'
import { pelagoPipelineSnapshotsRootReal } from './pelago-pipeline-folder-snapshot'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemory
} from '../pelago-org/pelago-department-memory'
import { addZtcSharedMemoryFact } from '../ztc-shared/ztc-shared-bot-store'

const TURN_WRAPPER_KEYS = new Set(['outcome', 'ok', 'outputPreview', 'error'])

function safeBotsRootFolder(): string | null {
  try {
    return botsRootFolder()
  } catch {
    return null
  }
}

/** Returns true when a folder workspace or path belongs to a hidden bot home or lives under `botsRootFolder()`. */
export async function isBotOwnedOrHiddenWorkspace(
  runtime: OrcaRuntimeService,
  candidate: { folderWorkspaceId?: string; folderPath: string }
): Promise<boolean> {
  const bots = runtime.bots?.list?.() ?? []
  if (
    candidate.folderWorkspaceId &&
    bots.some((bot) => bot?.folderWorkspaceId === candidate.folderWorkspaceId)
  ) {
    return true
  }
  const botsRoot = safeBotsRootFolder()
  if (!botsRoot) {
    return false
  }
  const resolvedBotsRoot = resolve(botsRoot)
  const realBotsRoot = await realpath(resolvedBotsRoot).catch(() => null)
  const resolvedCandidate = resolve(candidate.folderPath)
  const realCandidate = await realpath(resolvedCandidate).catch(() => null)
  const isInside = (root: string): boolean =>
    isPathInsideOrEqual(root, resolvedCandidate) ||
    (realCandidate !== null && isPathInsideOrEqual(root, realCandidate))
  return isInside(resolvedBotsRoot) || (realBotsRoot !== null && isInside(realBotsRoot))
}

export async function resolvePipelineShellCwdRoots(
  runtime: OrcaRuntimeService,
  worktreeId: string | null,
  triggerKind?: PelagoPipelineTriggerKind,
  workspaceRootOverride?: string
): Promise<{ fallbackCwd?: string; allowedRoots: string[] }> {
  const roots: string[] = []
  let fallbackCwd: string | undefined
  if (workspaceRootOverride?.trim()) {
    const snapRootReal = await pelagoPipelineSnapshotsRootReal()
    const overrideReal = resolve(await realpath(windowsFsPath(workspaceRootOverride)))
    if (!isInsideRealRoot(snapRootReal, overrideReal)) {
      throw new Error(
        'Pipeline shell gate refused: non-Git snapshot sandbox root is outside Pelago snapshot storage.'
      )
    }
    return { fallbackCwd: overrideReal, allowedRoots: [overrideReal] }
  }
  if (worktreeId) {
    const parsed = parseWorkspaceKey(worktreeId)
    if (parsed?.type === 'folder') {
      const folders =
        triggerKind === 'event'
          ? (runtime.listVisibleFolderWorkspaces?.() ?? runtime.listFolderWorkspaces?.() ?? [])
          : (runtime.listFolderWorkspaces?.() ?? [])
      const folder = folders.find((entry) => entry.id === parsed.folderWorkspaceId)
      if (
        folder?.folderPath &&
        (triggerKind !== 'event' ||
          !(await isBotOwnedOrHiddenWorkspace(runtime, {
            folderWorkspaceId: folder.id,
            folderPath: folder.folderPath
          })))
      ) {
        fallbackCwd = folder.folderPath
        roots.push(folder.folderPath)
      }
    } else {
      const targetId = parsed?.type === 'worktree' ? parsed.worktreeId : worktreeId
      try {
        const { worktrees } = await runtime.listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
        const hit = worktrees.find((wt) => wt.id === targetId || wt.id === worktreeId)
        if (
          hit?.path &&
          (triggerKind !== 'event' ||
            !(await isBotOwnedOrHiddenWorkspace(runtime, { folderPath: hit.path })))
        ) {
          fallbackCwd = hit.path
          roots.push(hit.path)
        }
      } catch {
        // Worktree catalog unavailable.
      }
    }
  }
  if (triggerKind === 'event') {
    if (!fallbackCwd) {
      throw new Error(
        'Event-triggered shell gate requires an active workspace worktreeId and cannot access _shared or bot home directories.'
      )
    }
    return { fallbackCwd, allowedRoots: roots }
  }
  const botsRoot = botsRootFolder()
  roots.push(resolve(botsRoot, ZTC_SHARED_FOLDER_NAME))
  for (const bot of runtime.bots.list()) {
    roots.push(botHomeFolder(bot, botsRoot))
  }
  return { fallbackCwd: fallbackCwd ?? roots[0], allowedRoots: roots }
}

export async function appendPipelineScopedMemory(
  runtime: OrcaRuntimeService,
  run: PelagoPipelineRun,
  mem: {
    scope: 'shared' | 'department' | 'bot'
    departmentId?: string
    botId?: string
    factText: string
    sourceLabel: string
    artifactId?: string
  }
): Promise<string> {
  const author = run.actsForOwner
    ? ({ kind: 'owner' } as const)
    : ({ kind: 'bot', sessionId: run.runId } as const)
  let message = 'Appended to memory'
  let scopeKey = 'shared'

  if (mem.scope === 'shared') {
    if (!run.actsForOwner) {
      throw new Error(
        'Only owner-authorized pipeline runs can write to the shared memory of the company.'
      )
    }
    const res = await addZtcSharedMemoryFact(runtime.bots.memory, {
      text: mem.factText,
      sourceLabel: mem.sourceLabel,
      by: author
    })
    message = res.alreadyInMemory ? 'Memory already recorded' : 'Appended to shared memory'
    scopeKey = 'shared'
  } else if (mem.scope === 'department') {
    if (!run.actsForOwner) {
      throw new Error('Only owner-authorized pipeline runs can write to shared department memory.')
    }
    if (!mem.departmentId) {
      throw new Error('Department memory sink requires a departmentId.')
    }
    const deptId = mem.departmentId
    message = await withPelagoDepartmentMemoryLock(deptId, async () => {
      const existing = await readPelagoDepartmentMemory(deptId)
      const cleanText = mem.factText.trim().replace(/\r?\n+/g, ' ')
      const line = `- [${botMemoryDate(new Date())}] ${cleanText} · from: ${mem.sourceLabel}`
      if (!existing.includes(cleanText)) {
        const next = existing.trimEnd() ? `${existing.trimEnd()}\n${line}\n` : `${line}\n`
        await writePelagoDepartmentMemory(deptId, next)
        return `Appended to department "${deptId}" memory`
      }
      return 'Department memory already recorded'
    })
    scopeKey = `department:${deptId}`
  } else {
    const targetBot = mem.botId ? runtime.bots.list().find((b) => b.id === mem.botId) : undefined
    if (!targetBot) {
      throw new Error(`Bot memory sink target not found: ${mem.botId ?? '(empty)'}`)
    }
    if (!run.actsForOwner && targetBot.id !== run.initiatedByBotId) {
      throw new Error('External pipeline runs cannot write into another bot’s private memory.')
    }
    const cleanText = `${mem.factText.trim().replace(/\r?\n+/g, ' ')} · from: ${mem.sourceLabel}`
    let stated = false
    await runtime.bots.memory.change(targetBot.id, botHomeFolder(targetBot), author, (file) => {
      const asked = quickAddBotMemoryChange(file, cleanText, botMemoryDate(new Date()))
      stated = asked.stated
      return asked.change
    })
    message = stated ? 'Bot memory already recorded' : `Appended to ${targetBot.name} memory`
    scopeKey = `bot:${targetBot.id}`
  }

  if (mem.artifactId) {
    await runtime.pelagoArtifacts
      .linkMemoryProvenance({ scopeKey, factText: mem.factText, artifactId: mem.artifactId })
      .catch(() => undefined)
  }
  return message
}

/** Extracts only explicit/fenced structured fields from a `bot.turn.*` result, excluding event wrapper keys. */
export function extractStructuredTurnResult(
  result: Record<string, unknown>
): Record<string, unknown> | null {
  const custom: Record<string, unknown> = {}
  let count = 0
  for (const [k, v] of Object.entries(result)) {
    if (!TURN_WRAPPER_KEYS.has(k)) {
      custom[k] = v
      count += 1
    }
  }
  return count > 0 ? custom : null
}
