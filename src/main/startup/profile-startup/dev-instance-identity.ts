import { createHash } from 'node:crypto'
import path from 'node:path'
import type { AppIdentity } from '../../../shared/app-lifecycle/identity/app-identity'

const BASE_APP_NAME = 'Pelago'
// Used on Windows only. Must equal PELAGO_WIN_APP_ID in config/ztc-release-overrides.cjs, which the
// installer writes into the shortcuts.
const BASE_APP_USER_MODEL_ID = 'com.ucasztc.pelago'
const MAX_LABEL_LENGTH = 80

export type DevInstanceIdentity = AppIdentity & {
  appUserModelId: string
  // Keep the macOS safeStorage Keychain name stable across dev branches and distinct from production.
  appName: string
}

export type ReadyAppIdentityHost = {
  isPackaged: boolean
  getPath(name: 'userData'): string
  setPath(name: 'userData', value: string): void
  setName(name: string): void
  setAppUserModelId(id: string): void
}

/** Electron fixes the Keychain service before ready. Rename dev only; packaged forks must retain their CFBundleName-derived encryption keys. */
export function shouldApplyPreReadyAppName(identity: Pick<AppIdentity, 'isDev'>): boolean {
  return identity.isDev
}

/** Apply post-ready OS identity while keeping canonical userData pinned so renaming to Pelago never shifts existing profiles. */
export function applyReadyAppIdentity(
  host: ReadyAppIdentityHost,
  identity: Pick<DevInstanceIdentity, 'appName' | 'appUserModelId'>,
  canonicalUserDataPath: string,
  options: { platform?: NodeJS.Platform; execPath?: string } = {}
): void {
  const platform = options.platform ?? process.platform
  if (platform === 'win32') {
    host.setAppUserModelId(
      host.isPackaged ? identity.appUserModelId : (options.execPath ?? process.execPath)
    )
  }
  // Post-ready naming preserves packaged Keychain identity; dev already renamed before ready.
  host.setName(identity.appName)
  if (host.getPath('userData') !== canonicalUserDataPath) {
    host.setPath('userData', canonicalUserDataPath)
  }
}

function cleanEnvValue(value: string | undefined): string | null {
  const trimmed = value?.replace(/\s+/g, ' ').trim()
  if (!trimmed) {
    return null
  }
  return trimmed.length > MAX_LABEL_LENGTH
    ? `${trimmed.slice(0, MAX_LABEL_LENGTH - 3)}...`
    : trimmed
}

function lastPathSegment(value: string): string {
  const normalized = value.replace(/\\/g, '/')
  return normalized.split('/').findLast(Boolean) ?? value
}

function formatLabel(branch: string | null, worktreeName: string | null): string | null {
  if (branch && worktreeName) {
    if (branch === worktreeName || lastPathSegment(branch) === worktreeName) {
      return worktreeName
    }
    return `${worktreeName} @ ${branch}`
  }
  return branch ?? worktreeName
}

function createDevAppUserModelId(identityKey: string | null): string {
  if (!identityKey) {
    return BASE_APP_USER_MODEL_ID
  }
  const hash = createHash('sha1').update(identityKey).digest('hex').slice(0, 10)
  return `${BASE_APP_USER_MODEL_ID}.dev.${hash}`
}

export function getDevInstanceIdentity(
  isDev: boolean,
  env: NodeJS.ProcessEnv = process.env
): DevInstanceIdentity {
  if (!isDev) {
    return {
      name: BASE_APP_NAME,
      appName: BASE_APP_NAME,
      isDev: false,
      devLabel: null,
      devBranch: null,
      devWorktreeName: null,
      devRepoRoot: null,
      dockBadgeLabel: null,
      appUserModelId: BASE_APP_USER_MODEL_ID
    }
  }

  const repoRoot = cleanEnvValue(env.ORCA_DEV_REPO_ROOT)
  const branch = cleanEnvValue(env.ORCA_DEV_BRANCH)
  const worktreeName =
    cleanEnvValue(env.ORCA_DEV_WORKTREE_NAME) ??
    cleanEnvValue(path.basename(repoRoot ?? process.cwd()))
  const devLabel = cleanEnvValue(env.ORCA_DEV_INSTANCE_LABEL) ?? formatLabel(branch, worktreeName)
  const dockTitle =
    cleanEnvValue(env.ORCA_DEV_DOCK_TITLE) ?? `${BASE_APP_NAME}: ${branch ?? devLabel ?? 'dev'}`

  return {
    name: dockTitle,
    // Share one dev Keychain key; branch identity remains in the display name.
    appName: `${BASE_APP_NAME} Dev`,
    isDev: true,
    devLabel,
    devBranch: branch,
    devWorktreeName: worktreeName,
    devRepoRoot: repoRoot,
    dockBadgeLabel: null,
    appUserModelId: createDevAppUserModelId(repoRoot ?? devLabel)
  }
}
