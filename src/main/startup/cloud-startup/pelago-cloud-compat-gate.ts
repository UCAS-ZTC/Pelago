// Opt-in gate for legacy upstream cloud relay, connector, push, feedback, and marketplace network calls.
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

export function isPelagoCloudCompatEnabled(
  settings?: Pick<GlobalSettings, 'pelagoCloudCompatEnabled'> | null
): boolean {
  return settings?.pelagoCloudCompatEnabled === true || process.env.PELAGO_CLOUD_COMPAT === '1'
}
