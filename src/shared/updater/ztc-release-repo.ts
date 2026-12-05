const envOwner = typeof process !== 'undefined' ? process.env.ZTC_RELEASE_OWNER?.trim() : undefined
const envRepo = typeof process !== 'undefined' ? process.env.ZTC_RELEASE_REPO?.trim() : undefined

export const ZTC_RELEASE_OWNER = envOwner || 'UCAS-ZTC'
export const ZTC_RELEASE_REPO_NAME = envRepo || 'Pelago'
export const ZTC_RELEASE_REPO = `${ZTC_RELEASE_OWNER}/${ZTC_RELEASE_REPO_NAME}`
export const ZTC_RELEASE_BASE_URL = `https://github.com/${ZTC_RELEASE_REPO}/releases`

/** Upstream Orca release this Pelago version is built on top of (MIT License). */
export const PELAGO_UPSTREAM_ORCA_VERSION = '1.4.290'

/**
 * Pelago uses clean SemVer public releases (`v0.0.1`, `v0.0.2`, ...), which are natively stable.
 * Kept for minimal upstream updater diff compatibility.
 */
export function ztcIsForkReleaseVersion(_version: string): boolean {
  return false
}
