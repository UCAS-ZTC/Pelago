import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  NEW_TAB_MENU_LAYOUT_SETTING,
  normalizeNewTabMenuLayout
} from '../../../shared/new-tab-menu/new-tab-menu-layout'
import {
  MAX_EXTERNAL_AGENTS_SETTING_ITEMS,
  normalizePelagoDefaultModelFabric,
  normalizePelagoEnabledExternalAgents
} from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'

type LegacyTerminalScrollbackSettingsUpdate = Partial<GlobalSettings> & {
  terminalScrollbackBytes?: unknown
}

const FORBIDDEN_OWN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function sanitizeRendererSettingsUpdate(
  args: Partial<GlobalSettings>
): Partial<GlobalSettings> {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return {}
  }
  const cleanRaw: Record<string, unknown> = {}
  for (const key of Object.keys(args)) {
    if (!FORBIDDEN_OWN_KEYS.has(key)) {
      cleanRaw[key] = (args as Record<string, unknown>)[key]
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Own prototype-pollution keys and legacy field are stripped before returning typed update.
  const { terminalScrollbackBytes: _legacyScrollbackBytes, ...sanitizedArgs } =
    cleanRaw as LegacyTerminalScrollbackSettingsUpdate
  void _legacyScrollbackBytes
  // Plugin consent and enablement require main's reviewed-fingerprint handlers.
  // Account configuration must stop old writers and commit through the host account operation.
  delete sanitizedArgs.antigravityChatAuth
  delete sanitizedArgs.pluginConsents
  delete sanitizedArgs.disabledPlugins
  delete sanitizedArgs.pluginExternalHostGrants
  // Main-owned: frozen rollout cohorts and one-shot stamps are written only on load.
  delete sanitizedArgs.floatingWorkspaceInSettings
  delete sanitizedArgs.floatingTerminalDefaultedForAllUsers
  delete sanitizedArgs.worktreeCardStyleInSettings
  // Telemetry identity, consent, and cohorts are main-owned.
  delete sanitizedArgs.telemetry
  if (
    'browserPasswordsFillRequiresReauth' in sanitizedArgs &&
    typeof sanitizedArgs.browserPasswordsFillRequiresReauth !== 'boolean'
  ) {
    delete sanitizedArgs.browserPasswordsFillRequiresReauth
  }
  if (
    Object.hasOwn(sanitizedArgs, 'pelagoCloudCompatEnabled') &&
    typeof sanitizedArgs.pelagoCloudCompatEnabled !== 'boolean'
  ) {
    delete sanitizedArgs.pelagoCloudCompatEnabled
  }
  if (
    Object.hasOwn(sanitizedArgs, 'quickChatEnabled') &&
    typeof sanitizedArgs.quickChatEnabled !== 'boolean'
  ) {
    delete sanitizedArgs.quickChatEnabled
  }
  if (
    Object.hasOwn(sanitizedArgs, 'quickChatForegroundContextEnabled') &&
    typeof sanitizedArgs.quickChatForegroundContextEnabled !== 'boolean'
  ) {
    delete sanitizedArgs.quickChatForegroundContextEnabled
  }
  if (
    Object.hasOwn(sanitizedArgs, 'pipMonitorEnabled') &&
    typeof sanitizedArgs.pipMonitorEnabled !== 'boolean'
  ) {
    delete sanitizedArgs.pipMonitorEnabled
  }
  if (Object.hasOwn(sanitizedArgs, 'quickChatShortcut')) {
    const rawShortcut = sanitizedArgs.quickChatShortcut
    if (typeof rawShortcut === 'string' && rawShortcut.trim().length > 0 && rawShortcut.trim().length <= 64) {
      sanitizedArgs.quickChatShortcut = rawShortcut.trim()
    } else {
      delete sanitizedArgs.quickChatShortcut
    }
  }
  if (Object.hasOwn(sanitizedArgs, 'pelagoEnabledExternalAgents')) {
    const rawList = sanitizedArgs.pelagoEnabledExternalAgents
    if (Array.isArray(rawList) && rawList.length <= MAX_EXTERNAL_AGENTS_SETTING_ITEMS) {
      sanitizedArgs.pelagoEnabledExternalAgents = normalizePelagoEnabledExternalAgents(rawList)
    } else {
      delete sanitizedArgs.pelagoEnabledExternalAgents
    }
  }
  if (Object.hasOwn(sanitizedArgs, 'pelagoDefaultModelFabric')) {
    if (sanitizedArgs.pelagoDefaultModelFabric === null) {
      sanitizedArgs.pelagoDefaultModelFabric = null
    } else {
      const normalized = normalizePelagoDefaultModelFabric(sanitizedArgs.pelagoDefaultModelFabric)
      if (normalized) {
        sanitizedArgs.pelagoDefaultModelFabric = normalized
      } else {
        delete sanitizedArgs.pelagoDefaultModelFabric
      }
    }
  }
  for (const key of Object.values(NEW_TAB_MENU_LAYOUT_SETTING)) {
    if (key in sanitizedArgs) {
      sanitizedArgs[key] = normalizeNewTabMenuLayout(sanitizedArgs[key])
    }
  }
  return sanitizedArgs
}
