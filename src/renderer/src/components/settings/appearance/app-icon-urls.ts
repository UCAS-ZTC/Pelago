import classicIconUrl from '../../../../../../resources/icon.png?url'
import {
  DEFAULT_APP_ICON_ID,
  type BuiltInAppIconId
} from '../../../../../shared/app-lifecycle/identity/app-icon'

/** Visible built-in app icons in the Pelago picker (legacy Orca whale variants are retired). */
export const VISIBLE_BUILT_IN_APP_ICON_IDS: readonly BuiltInAppIconId[] = [DEFAULT_APP_ICON_ID]

export const APP_ICON_URLS = {
  classic: classicIconUrl,
  // Legacy whale icon IDs fall back to Pelago Classic so migrated profiles never render whale art.
  watercolor: classicIconUrl,
  blue: classicIconUrl
} satisfies Record<BuiltInAppIconId, string>

/** The built-in icon the app shows; custom and retired legacy icons fall back to Classic. */
export function getBuiltInAppIconUrl(_value: unknown): string {
  return APP_ICON_URLS[DEFAULT_APP_ICON_ID]
}
