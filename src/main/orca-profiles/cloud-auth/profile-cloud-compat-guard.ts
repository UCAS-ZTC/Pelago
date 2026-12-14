// Electron-free guard preventing Orca Cloud auth/console actions when Pelago Cloud Compatibility Mode is off.
import { readFile } from 'node:fs/promises'
import type { OrcaProfileAuthStatus } from '../../../shared/orca-profiles/orca-profiles'
import { readProfileStateDomains } from '../../persistence/profile-state/documents/profile-state-domain-reader'
import { isPelagoCloudCompatEnabled } from '../../startup/cloud-startup/pelago-cloud-compat-gate'
import type { ActiveOrcaProfileState } from '../profile-index-store'
import {
  getOrcaProfileDataFile,
  getOrcaProfileStateDatabaseFile,
  hasOrcaProfileStateDatabase
} from '../profile-storage-paths'
import { getOrcaProfileAuthStatusFromProfile } from './profile-cloud-auth-status'

export const CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR =
  'Orca Cloud sign-in is disabled in standalone Pelago. Enable Pelago Cloud Compatibility Mode in Settings → Advanced to sign in.'

export type CloudCompatCheck = () => boolean

function hasCloudCompatFlag(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.hasOwn(value, 'pelagoCloudCompatEnabled') &&
    Reflect.get(value, 'pelagoCloudCompatEnabled') === true
  )
}

export async function isCloudCompatAllowedForProfile(
  profileId: string,
  userDataPath: string,
  isCloudCompatEnabled?: CloudCompatCheck
): Promise<boolean> {
  if (isPelagoCloudCompatEnabled(null)) {
    return true
  }
  if (typeof isCloudCompatEnabled === 'function') {
    return isCloudCompatEnabled() === true
  }
  try {
    if (hasOrcaProfileStateDatabase(profileId, userDataPath)) {
      const domains = readProfileStateDomains(
        getOrcaProfileStateDatabaseFile(profileId, userDataPath),
        profileId,
        ['settings']
      )
      return domains.kind === 'values' && hasCloudCompatFlag(domains.values.get('settings'))
    }
    const parsed: unknown = JSON.parse(
      await readFile(getOrcaProfileDataFile(profileId, userDataPath), 'utf8')
    )
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return hasCloudCompatFlag(Reflect.get(parsed, 'settings'))
    }
  } catch {
    // Fail closed when profile settings are absent or unreadable.
  }
  return false
}

export async function guardCloudAuthCompat(
  active: ActiveOrcaProfileState,
  userDataPath: string,
  isCloudCompatEnabled?: CloudCompatCheck
): Promise<{ status: 'failed'; auth: OrcaProfileAuthStatus; error: string } | null> {
  if (await isCloudCompatAllowedForProfile(active.profile.id, userDataPath, isCloudCompatEnabled)) {
    return null
  }
  return {
    status: 'failed',
    auth: getOrcaProfileAuthStatusFromProfile(active, userDataPath),
    error: CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR
  }
}

export const guardCloudSignInCompat = guardCloudAuthCompat
