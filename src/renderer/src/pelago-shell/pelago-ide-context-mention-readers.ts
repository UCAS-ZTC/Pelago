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
const MAX_GIT_DIFF_CHARS = 6_000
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

export async function readActiveBottomTerminalSnippet(): Promise<string> {
  const collected: string[] = []
  const appendTerminal = (terminal: unknown): boolean => {
    if (!terminal || typeof terminal !== 'object') {
      return false
    }
    const text = readTerminalContextText(
      terminal as Parameters<typeof readTerminalContextText>[0]
    ).trim()
    if (!text) {
      return false
    }
    collected.push(text)
    return true
  }
  forEachVisibleInternalPane((pane) => {
    appendTerminal(pane.terminal)
    return collected.length > 0
  })
  if (collected.length === 0) {
    forEachLivePaneForDesyncSentinel((_key, pane) => {
      if (collected.length === 0) {
        appendTerminal(pane.terminal)
      }
    })
  }
  const merged = collected.join('\n')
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
    const summaryLines = snap.changes.slice(0, 20).map((c) => `${c.status}: ${c.path}`)
    return `${snap.changedFileCount} changed (+${snap.addedLines}/-${snap.removedLines})\n${summaryLines.join('\n')}`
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
    let budget = MAX_GIT_DIFF_CHARS
    for (const entry of args.gitEntries.slice(0, 5)) {
      if (budget <= 200) {
        break
      }
      try {
        const diff = await getRuntimeGitDiff(
          { target, worktreeId: args.worktreeId, worktreePath: args.worktreePath, connectionId },
          { filePath: entry.path, staged: entry.area === 'staged', oldPath: entry.oldPath }
        )
        if (diff.kind === 'text') {
          const snippet = diff.modifiedContent.slice(0, Math.min(1200, budget))
          lines.push(`--- ${entry.path} ---\n${snippet}`)
          budget -= snippet.length
        }
      } catch {
        // Skip unreadable diff entry cleanly.
      }
    }
  }
  return lines.join('\n').slice(0, MAX_GIT_DIFF_CHARS)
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
