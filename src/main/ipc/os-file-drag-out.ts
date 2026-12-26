// Validated native OS drag-out IPC helper (`webContents.startDrag`) with strict root & symlink confinement.
import fs from 'node:fs'
import path from 'node:path'
import { ipcMain, nativeImage } from 'electron'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { isWindowsReservedDeviceName } from '../filesystem/windows-entry-name'
import { getAgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { nativeChatPasteFolder } from '../native-chat/paste-files/native-chat-paste-files'
import type { Store } from '../persistence/loading-store/store'
import { botsRootFolder } from '../bots/bot-home'
import {
  PELAGO_DELIVERABLES_SUBDIR,
  pelagoCompanyDeliverablesDir,
  pelagoCompanyExportsDir
} from '../bots/pelago-shared-deliverables'
import { PELAGO_DEPARTMENTS_FOLDER } from '../bots/pelago-org/pelago-department-memory'
import { hasRemoteFilesystemOwner } from './filesystem/access/remote-filesystem-owner'
import {
  isDeviceNamespacePath,
  isNetworkSharePath
} from './filesystem/access/automatic-load-path-text'
import { getFloatingWorkspaceFileRoots } from './worktrees/floating-workspace-directory'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'

// Minimal 16x16 transparent PNG data URL fallback so synchronous `startDrag` never misses the OS gesture.
const FALLBACK_DRAG_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAQAAAC1+jfqAAAAEElEQVR42mNkIAAYRxWMJAAABAABa8/1tQAAAABJRU5ErkJggg=='

const UNC_OR_DEVICE_PREFIX_RE = /^(?:\\\\|\/\/)/

function isBlockedRawOrResolvedPath(candidate: string): boolean {
  if (!candidate || candidate.includes('\0')) {
    return true
  }
  if (
    UNC_OR_DEVICE_PREFIX_RE.test(candidate) ||
    isNetworkSharePath(candidate) ||
    isDeviceNamespacePath(candidate) ||
    isWindowsReservedDeviceName(candidate)
  ) {
    return true
  }
  return false
}

function hasSymlinkComponentWithinRoot(rootPath: string, candidatePath: string): boolean {
  const rel = path.relative(rootPath, candidatePath)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return false
  }
  let cursor = rootPath
  for (const segment of rel.split(/[\\/]+/)) {
    if (!segment || segment === '.') {
      continue
    }
    cursor = path.join(cursor, segment)
    try {
      if (fs.lstatSync(cursor).isSymbolicLink()) {
        return true
      }
    } catch {
      return true
    }
  }
  return false
}

function addExistingSafeRoot(out: Set<string>, rawRoot: string | null | undefined): void {
  if (typeof rawRoot !== 'string') {
    return
  }
  const trimmed = rawRoot.trim()
  if (!trimmed || isBlockedRawOrResolvedPath(trimmed) || !path.isAbsolute(trimmed)) {
    return
  }
  const resolved = path.resolve(trimmed)
  if (isBlockedRawOrResolvedPath(resolved)) {
    return
  }
  out.add(resolved)
}

function collectDepartmentDeliverableRoots(out: Set<string>, botsRoot: string): void {
  const deptsDir = path.join(botsRoot, PELAGO_DEPARTMENTS_FOLDER)
  try {
    const entries = fs.readdirSync(deptsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        addExistingSafeRoot(out, path.join(deptsDir, entry.name, PELAGO_DELIVERABLES_SUBDIR))
      }
    }
  } catch {
    // Department deliverables directory may not exist yet.
  }
}

/** Collects synchronous local workspace, deliverable, and temp attachment roots authorized for OS drag-out. */
export function collectAuthorizedDragOutRoots(store?: Store): string[] {
  const roots = new Set<string>()
  if (store) {
    for (const repo of store.getRepos()) {
      if (!hasRemoteFilesystemOwner(repo)) {
        addExistingSafeRoot(roots, repo.path)
      }
    }
    for (const folder of store.getFolderWorkspaces?.() ?? []) {
      if (!hasRemoteFilesystemOwner(folder)) {
        addExistingSafeRoot(roots, folder.folderPath)
      }
    }
    for (const group of store.getProjectGroups?.() ?? []) {
      if (group.parentPath && !hasRemoteFilesystemOwner(group)) {
        addExistingSafeRoot(roots, group.parentPath)
      }
    }
    addExistingSafeRoot(roots, store.getSettings?.().workspaceDir)
    const floatingRoots = getFloatingWorkspaceFileRoots(store)
    for (const root of [...floatingRoots.extraRoots, ...floatingRoots.exactRoots]) {
      addExistingSafeRoot(roots, root)
    }
  }
  const attachmentStore = getAgentSessionAttachmentStore()
  if (attachmentStore?.rootDir) {
    addExistingSafeRoot(roots, attachmentStore.rootDir)
  }
  if (hasAppEnvironment()) {
    try {
      addExistingSafeRoot(roots, nativeChatPasteFolder())
    } catch {
      // Ignore unavailable paste folder in minimal environments.
    }
    try {
      const botsRoot = botsRootFolder()
      addExistingSafeRoot(roots, pelagoCompanyDeliverablesDir(botsRoot))
      addExistingSafeRoot(roots, pelagoCompanyExportsDir(botsRoot))
      collectDepartmentDeliverableRoots(roots, botsRoot)
    } catch {
      // Ignore unavailable bot deliverables root in minimal environments.
    }
  }
  return [...roots]
}

/**
 * Validates a local file path for native OS drag-out:
 * - Rejects Windows UNC (`\\`, `//`) and device paths (`\\?\`, `\\.\`) BEFORE any filesystem syscall.
 * - Rejects symlinks (via `lstatSync` + `realpathSync`) and non-regular files.
 * - Fails closed unless the canonical target sits inside an explicitly authorized root.
 */
export function resolveDraggableLocalFile(
  rawPath: unknown,
  allowedRoots: readonly string[] = []
): string | null {
  if (typeof rawPath !== 'string') {
    return null
  }
  const trimmed = rawPath.trim()
  if (!trimmed || isBlockedRawOrResolvedPath(trimmed) || !path.isAbsolute(trimmed)) {
    return null
  }
  if (allowedRoots.length === 0) {
    return null
  }
  const resolved = path.resolve(trimmed)
  if (isBlockedRawOrResolvedPath(resolved)) {
    return null
  }

  let lstat: fs.Stats
  try {
    lstat = fs.lstatSync(resolved)
  } catch {
    return null
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    return null
  }

  let realTarget: string
  try {
    realTarget = fs.realpathSync(resolved)
  } catch {
    return null
  }
  if (isBlockedRawOrResolvedPath(realTarget)) {
    return null
  }

  for (const rawRoot of allowedRoots) {
    if (typeof rawRoot !== 'string') {
      continue
    }
    const rootTrimmed = rawRoot.trim()
    if (!rootTrimmed || isBlockedRawOrResolvedPath(rootTrimmed) || !path.isAbsolute(rootTrimmed)) {
      continue
    }
    const resolvedRoot = path.resolve(rootTrimmed)
    let realRoot: string
    try {
      realRoot = fs.realpathSync(resolvedRoot)
    } catch {
      continue
    }
    if (isBlockedRawOrResolvedPath(realRoot)) {
      continue
    }
    if (!isDescendantOrEqual(realTarget, realRoot)) {
      continue
    }
    // Reject any symlink directory traversal inside the authorized root.
    if (
      isDescendantOrEqual(resolved, resolvedRoot) &&
      hasSymlinkComponentWithinRoot(resolvedRoot, resolved)
    ) {
      return null
    }
    if (hasSymlinkComponentWithinRoot(realRoot, realTarget)) {
      return null
    }
    return realTarget
  }
  return null
}

export function registerOsFileDragOutIpc(store?: Store): void {
  ipcMain.removeAllListeners('app:startDragFile')
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.on('app:startDragFile', 'main-only', (event, rawPath: unknown) => {
    if (event.sender.isDestroyed()) {
      return
    }
    const resolved = resolveDraggableLocalFile(rawPath, collectAuthorizedDragOutRoots(store))
    if (!resolved) {
      return
    }
    const icon = nativeImage.createFromDataURL(FALLBACK_DRAG_ICON_DATA_URL)
    event.sender.startDrag({ file: resolved, icon })
  })
}
