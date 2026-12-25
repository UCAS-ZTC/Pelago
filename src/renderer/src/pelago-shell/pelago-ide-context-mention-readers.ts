// Context materialization and workspace/git/terminal/doc readers for PelagoIdeContextMentionPopover.
import { readTerminalContextText } from '@/lib/agent-session/context/terminal-context-text'
import {
  forEachLivePaneForDesyncSentinel,
  forEachVisibleInternalPane
} from '@/lib/pane-manager/pane-manager-registry'
import { joinPath } from '@/lib/path'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { buildWorkspaceFileContextForFile } from '@/runtime/files/workspace-file-host-routing'
import { getFolderSnapshotStatusDiff } from '@/runtime/filesystem/folder-snapshot-client'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getRuntimeGitDiff } from '@/runtime/source-control/git/runtime-git-diff-client'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import {
  buildUnifiedDiffBlock,
  scrubContextSnippet,
  truncateAtLineBoundary
} from './pelago-ide-context-diff-format'

export type PelagoIdeContextKind = 'file' | 'folder' | 'git' | 'terminal' | 'doc'

export type PelagoIdeContextAttachment = {
  id: string
  kind: PelagoIdeContextKind
  label: string
  detail?: string
  path?: string
  content?: string
}

const MAX_DOC_CHARS = 4_000
const MAX_GIT_DIFF_CHARS = 8_000
const MAX_PER_FILE_DIFF_CHARS = 2_400
const MAX_GIT_PATCH_FILES = 10
const MAX_TERMINAL_CHARS = 4_000

export function isDocPath(relPath: string): boolean {
  const lower = relPath.toLowerCase()
  return (
    /\.(?:md|mdx|txt|rst)$/i.test(lower) ||
    lower.startsWith('docs/') ||
    lower.includes('/docs/') ||
    /(?:^|\/)readme(?:\.[^/]*)?$/i.test(lower)
  )
}

export function materializePelagoIdePromptWithContexts(
  prompt: string,
  attachments: readonly PelagoIdeContextAttachment[]
): string {
  if (attachments.length === 0) {
    return prompt
  }
  const blocks: string[] = []
  for (const item of attachments) {
    if (item.kind === 'file' && item.path) {
      blocks.push(`[Context file: ${item.path}]`)
    } else if (item.kind === 'folder' && item.path) {
      blocks.push(`[Context folder: ${item.path}]`)
    } else if (item.kind === 'doc' && item.path) {
      blocks.push(
        item.content
          ? `[Context doc: ${item.path}]\n${item.content}`
          : `[Context doc: ${item.path}]`
      )
    } else if (item.kind === 'git' && item.content) {
      blocks.push(`[Context Git changes]\n${item.content}`)
    } else if (item.kind === 'terminal' && item.content) {
      blocks.push(`[Context terminal output]\n\`\`\`\n${item.content}\n\`\`\``)
    }
  }
  return blocks.length === 0 ? prompt : `${blocks.join('\n\n')}\n\n${prompt}`
}

function readPaneTabId(container: HTMLElement | null | undefined): string | null {
  if (!container || typeof container.closest !== 'function') {
    return null
  }
  return container.closest('[data-terminal-tab-id]')?.getAttribute('data-terminal-tab-id') ?? null
}

function extractTabIdFromPaneKey(paneKey: string): string | null {
  const delimiter = paneKey.indexOf(':')
  return delimiter > 0 ? paneKey.slice(0, delimiter) : null
}

export async function readActiveBottomTerminalSnippet(worktreeId?: string | null): Promise<string> {
  const state = useAppStore.getState()
  const scopedWorktreeId = worktreeId ?? null
  const worktreeTabs = scopedWorktreeId ? (state.tabsByWorktree[scopedWorktreeId] ?? []) : []
  const allowedTabIds = scopedWorktreeId ? new Set(worktreeTabs.map((tab) => tab.id)) : null
  if (scopedWorktreeId && allowedTabIds && allowedTabIds.size === 0) {
    return ''
  }
  const preferredTabId = scopedWorktreeId
    ? (state.activeTabIdByWorktree[scopedWorktreeId] ?? worktreeTabs[0]?.id ?? null)
    : null

  const preferredTexts: string[] = []
  const fallbackTexts: string[] = []
  const readText = (terminal: unknown): string => {
    if (!terminal || typeof terminal !== 'object') {
      return ''
    }
    return readTerminalContextText(
      terminal as Parameters<typeof readTerminalContextText>[0]
    ).trim()
  }

  forEachVisibleInternalPane((pane) => {
    const paneTabId = readPaneTabId(pane.container)
    if (allowedTabIds) {
      if (!paneTabId || !allowedTabIds.has(paneTabId)) {
        return false
      }
    }
    const text = readText(pane.terminal)
    if (!text) {
      return false
    }
    if (!preferredTabId || paneTabId === preferredTabId) {
      preferredTexts.push(text)
      return true
    }
    fallbackTexts.push(text)
    return false
  })

  if (preferredTexts.length === 0 && fallbackTexts.length === 0) {
    forEachLivePaneForDesyncSentinel((paneKey, pane) => {
      const paneTabId = extractTabIdFromPaneKey(paneKey)
      if (allowedTabIds && (!paneTabId || !allowedTabIds.has(paneTabId))) {
        return
      }
      const text = readText(pane.terminal)
      if (!text) {
        return
      }
      if (!preferredTabId || paneTabId === preferredTabId) {
        if (preferredTexts.length === 0) {
          preferredTexts.push(text)
        }
      } else if (fallbackTexts.length === 0) {
        fallbackTexts.push(text)
      }
    })
  }

  const chosen = preferredTexts.length > 0 ? preferredTexts : fallbackTexts
  const merged = scrubContextSnippet(chosen.join('\n'))
  if (!merged) {
    return ''
  }
  return merged.split('\n').slice(-80).join('\n').slice(-MAX_TERMINAL_CHARS)
}

export async function collectGitOrFolderDiffSummary(args: {
  worktreeId: string
  worktreePath: string | null
  hostId: ExecutionHostId
  isGitWorkspace: boolean
  gitEntries: readonly GitStatusEntry[]
}): Promise<string> {
  if (!args.isGitWorkspace) {
    const snap = await getFolderSnapshotStatusDiff({
      workspaceId: args.worktreeId,
      ...(args.worktreePath ? { sourceDir: args.worktreePath } : {}),
      executionHostId: args.hostId
    })
    if (snap.changes.length === 0) {
      return ''
    }
    const lines: string[] = [
      `${snap.changedFileCount} changed (+${snap.addedLines}/-${snap.removedLines})`,
      ...snap.changes.slice(0, 20).map((c) => `${c.status}: ${c.path}`)
    ]
    let budget = MAX_GIT_DIFF_CHARS - lines.join('\n').length
    for (const change of snap.changes.slice(0, MAX_GIT_PATCH_FILES)) {
      if (budget <= 160) {
        break
      }
      if (change.sensitive) {
        lines.push(`--- ${change.path} ---\n[sensitive file diff redacted]`)
        continue
      }
      if (change.isBinary) {
        lines.push(`--- ${change.path} ---\n[binary file changed]`)
        continue
      }
      const hunkText = change.diffHunk?.trim()
        ? truncateAtLineBoundary(
            scrubContextSnippet(change.diffHunk.trim()),
            Math.min(MAX_PER_FILE_DIFF_CHARS, budget)
          )
        : change.originalContent !== undefined || change.modifiedContent !== undefined
          ? buildUnifiedDiffBlock(
              change.path,
              change.path,
              change.originalContent ?? '',
              change.modifiedContent ?? '',
              Math.min(MAX_PER_FILE_DIFF_CHARS, budget)
            )
          : ''
      if (hunkText) {
        lines.push(hunkText)
        budget -= hunkText.length + 1
      }
    }
    return truncateAtLineBoundary(lines.join('\n'), MAX_GIT_DIFF_CHARS)
  }
  if (args.gitEntries.length === 0) {
    return ''
  }
  const lines: string[] = args.gitEntries
    .slice(0, 30)
    .map((e) => `${e.area === 'staged' ? 'staged' : 'unstaged'} ${e.status}: ${e.path}`)
  if (args.worktreePath) {
    const state = useAppStore.getState()
    const envId = runtimeEnvironmentIdOrLocalUnlessTwin(state, args.worktreeId)
    const target = runtimeTargetForOwnerEnvironment(envId)
    const connectionId = getConnectionIdFromState(state, args.worktreeId) ?? undefined
    let budget = MAX_GIT_DIFF_CHARS - lines.join('\n').length
    for (const entry of args.gitEntries.slice(0, MAX_GIT_PATCH_FILES)) {
      if (budget <= 160) {
        break
      }
      try {
        const diff = await getRuntimeGitDiff(
          { target, worktreeId: args.worktreeId, worktreePath: args.worktreePath, connectionId },
          { filePath: entry.path, staged: entry.area === 'staged', oldPath: entry.oldPath }
        )
        if (diff.kind === 'binary') {
          const binaryNotice = `--- ${entry.path} ---\n[binary file changed]`
          lines.push(binaryNotice)
          budget -= binaryNotice.length + 1
        } else if (diff.kind === 'text') {
          const patch = buildUnifiedDiffBlock(
            entry.oldPath ?? entry.path,
            entry.path,
            diff.originalContent,
            diff.modifiedContent,
            Math.min(MAX_PER_FILE_DIFF_CHARS, budget)
          )
          if (patch) {
            lines.push(patch)
            budget -= patch.length + 1
          }
        }
      } catch {
        // Skip unreadable diff entry cleanly.
      }
    }
  }
  return truncateAtLineBoundary(lines.join('\n'), MAX_GIT_DIFF_CHARS)
}

export async function readDocFileSnippet(
  worktreeId: string,
  worktreePath: string | null,
  relPath: string
): Promise<string | undefined> {
  if (!worktreePath) {
    return undefined
  }
  try {
    const fullPath = joinPath(worktreePath, relPath)
    const ctx = buildWorkspaceFileContextForFile(worktreeId, worktreePath, fullPath)
    const res = await readRuntimeFileContent({
      target: ctx.target,
      filePath: fullPath,
      relativePath: relPath,
      worktreeId,
      connectionId: ctx.connectionId
    })
    return res.isBinary || !res.content ? undefined : res.content.slice(0, MAX_DOC_CHARS)
  } catch {
    return undefined
  }
}
