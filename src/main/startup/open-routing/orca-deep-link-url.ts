import { isPluginInstallLinkArgument } from '../../../shared/plugins/catalog/plugin-install-link'
import { parseSkillShareId } from '../../../shared/skills/sharing/skill-share-link'

const PELAGO_SCHEME_PREFIX = /^pelago:\/\//i

/** Normalize `pelago://` deep links onto the internal `orca://` scheme so shared parsers accept both identically. */
export function normalizeDeepLinkScheme(value: string): string {
  const trimmed = value.trim()
  return PELAGO_SCHEME_PREFIX.test(trimmed)
    ? trimmed.replace(PELAGO_SCHEME_PREFIX, 'orca://')
    : value
}

/** macOS open-url: claim only links Pelago/Orca routes, so other schemes keep their default handling. */
export function isRoutedOrcaDeepLink(url: string): boolean {
  const normalized = normalizeDeepLinkScheme(url)
  return parseSkillShareId(normalized) !== null || isPluginInstallLinkArgument(normalized)
}
