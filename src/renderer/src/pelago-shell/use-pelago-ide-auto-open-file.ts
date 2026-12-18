// Auto-opens a sensible starter file when the dedicated IDE editor mounts with zero open files.
import { useEffect, useRef } from 'react'
import { readFileExplorerDirectory } from '@/components/right-sidebar/file-explorer/tree/file-explorer-directory-listing'
import { basename, joinPath } from '@/lib/path'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'

const PREFERRED_ENTRY_FILENAMES = new Set([
  'package.json',
  'readme.md',
  'index.ts',
  'index.tsx',
  'main.ts',
  'app.tsx',
  'main.py',
  'pyproject.toml',
  'cargo.toml',
  'go.mod'
])

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.ttf',
  '.woff',
  '.woff2',
  '.mp4',
  '.mp3'
])

function isReadableTextName(name: string): boolean {
  if (!name || name.startsWith('.')) {
    return false
  }
  const dot = name.lastIndexOf('.')
  if (dot === -1) {
    return true
  }
  return !BINARY_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

export function useAutoOpenIdeEntryFile(
  worktreeId: string | null,
  openFileCount: number,
  enabled: boolean
): void {
  const activeWorktree = useActiveWorktree()
  const attemptedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (!enabled || !worktreeId || openFileCount > 0 || attemptedRef.current.has(worktreeId)) {
      return
    }
    const worktreePath = activeWorktree?.id === worktreeId ? activeWorktree.path : null
    if (!worktreePath) {
      return
    }
    let cancelled = false

    const openWithOwner = (rel: string): void => {
      const state = useAppStore.getState()
      const runtimeEnvironmentId = runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId)
      state.openFile(
        {
          filePath: joinPath(worktreePath, rel),
          relativePath: rel,
          worktreeId,
          runtimeEnvironmentId: runtimeEnvironmentId ?? undefined,
          language: detectLanguage(rel),
          mode: 'edit'
        },
        {
          preview: false,
          suppressActiveRuntimeFallback: runtimeEnvironmentId === null
        }
      )
    }

    const pickAndOpen = async (): Promise<void> => {
      const state = useAppStore.getState()
      const gitModified = (state.gitStatusByWorktree[worktreeId] ?? []).find(
        (entry) => entry.status !== 'deleted' && isReadableTextName(basename(entry.path))
      )
      if (gitModified) {
        attemptedRef.current.add(worktreeId)
        openWithOwner(gitModified.path.replaceAll('\\', '/'))
        return
      }

      try {
        const listing = await readFileExplorerDirectory(worktreeId, worktreePath, worktreePath)
        if (cancelled) {
          return
        }
        const entries = listing.entries
        const srcDir = entries.find((e) => e.isDirectory && e.name === 'src')
        if (srcDir) {
          try {
            const srcListing = await readFileExplorerDirectory(
              worktreeId,
              worktreePath,
              joinPath(worktreePath, 'src')
            )
            if (cancelled) {
              return
            }
            const srcFile = srcListing.entries.find(
              (e) => !e.isDirectory && isReadableTextName(e.name)
            )
            if (srcFile) {
              attemptedRef.current.add(worktreeId)
              openWithOwner(`src/${srcFile.name}`)
              return
            }
          } catch {
            // Fall through to root entry files if src cannot be listed.
          }
        }
        const files = entries.filter((e) => !e.isDirectory && isReadableTextName(e.name))
        const preferred =
          files.find((f) => PREFERRED_ENTRY_FILENAMES.has(f.name.toLowerCase())) ?? files[0]
        attemptedRef.current.add(worktreeId)
        if (preferred) {
          openWithOwner(preferred.name)
        }
      } catch {
        // Leave unattempted on transient SSH/WSL startup errors so reconnect can populate the editor.
      }
    }

    void pickAndOpen()
    return () => {
      cancelled = true
    }
  }, [activeWorktree?.id, activeWorktree?.path, enabled, openFileCount, worktreeId])
}
