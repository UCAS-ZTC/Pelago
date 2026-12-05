// Curates Pelago's 7 zero-duplicate Settings sidebar groups while preserving every upstream pane for deep-links and search.
import type {
  SettingsNavGroup,
  SettingsNavSection
} from '@/components/settings/navigation/settings-navigation-types'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export type PelagoSettingsGroupDef = {
  id: string
  titleKey: string
  titleDefault: string
  sectionIds: readonly string[]
}

export const PELAGO_SETTINGS_NAV_GROUPS: readonly PelagoSettingsGroupDef[] = [
  {
    id: 'general-appearance',
    titleKey: 'ztc.settings.groups.generalAppearance',
    titleDefault: 'General & Appearance',
    sectionIds: ['general', 'appearance']
  },
  {
    id: 'ai-engine',
    titleKey: 'ztc.settings.groups.aiEngine',
    titleDefault: 'AI Engine & Accounts',
    sectionIds: [
      'agents',
      'chat',
      'accounts',
      'bots',
      'computer-use',
      'voice',
      'orchestration',
      'session-history'
    ]
  },
  {
    id: 'workspace-terminal',
    titleKey: 'ztc.settings.groups.workspaceTerminal',
    titleDefault: 'Workspace & Terminal',
    sectionIds: [
      'terminal',
      'quick-commands',
      'git',
      'input',
      'browser',
      'mobile-emulator',
      'floating-workspace',
      'workspace-cleanup'
    ]
  },
  {
    id: 'notifications-shortcuts',
    titleKey: 'ztc.settings.groups.notificationsShortcuts',
    titleDefault: 'Notifications & Shortcuts',
    sectionIds: ['notifications', 'shortcuts']
  },
  {
    id: 'remote-mobile',
    titleKey: 'ztc.settings.groups.remoteMobile',
    titleDefault: 'Remote & Mobile',
    sectionIds: ['servers', 'ssh']
  },
  {
    id: 'privacy-security',
    titleKey: 'ztc.settings.groups.privacySecurity',
    titleDefault: 'Privacy, Security & Permissions',
    sectionIds: ['developer-permissions', 'privacy', 'orca-account']
  },
  {
    id: 'stats-advanced',
    titleKey: 'ztc.settings.groups.statsAdvanced',
    titleDefault: 'Stats & Advanced',
    sectionIds: ['stats', 'advanced', 'experimental', 'dev']
  }
] as const

/** Panes relocated to their canonical top-level Pelago domain (still deep-linkable and indexed in search). */
const RELOCATED_SETTINGS_SECTION_IDS = new Set([
  'mcp-servers',
  'integrations',
  'tasks',
  'linear',
  'automations',
  'artifacts',
  'share-skills',
  'shared-links',
  'plugins',
  'mobile'
])

const RELOCATED_FALLBACK_GROUP: Record<string, string> = {
  'setup-guide': 'general-appearance',
  'mcp-servers': 'ai-engine',
  integrations: 'workspace-terminal',
  tasks: 'workspace-terminal',
  linear: 'ai-engine',
  automations: 'ai-engine',
  artifacts: 'workspace-terminal',
  'share-skills': 'ai-engine',
  'shared-links': 'ai-engine',
  plugins: 'stats-advanced',
  mobile: 'remote-mobile',
  'computer-use': 'ai-engine'
}

const SECTION_TO_GROUP_DEF = new Map<string, PelagoSettingsGroupDef>()
for (const group of PELAGO_SETTINGS_NAV_GROUPS) {
  for (const sectionId of group.sectionIds) {
    SECTION_TO_GROUP_DEF.set(sectionId, group)
  }
}

export function isRelocatedSettingsSection(sectionId: string): boolean {
  return RELOCATED_SETTINGS_SECTION_IDS.has(sectionId) || sectionId.startsWith('bot-')
}

export function getPelagoGroupIdForSection(sectionId: string): string {
  const direct = SECTION_TO_GROUP_DEF.get(sectionId)
  if (direct) {
    return direct.id
  }
  if (sectionId.startsWith('bot-')) {
    return 'ai-engine'
  }
  return RELOCATED_FALLBACK_GROUP[sectionId] ?? 'stats-advanced'
}

/** Returns localized titles for all 7 canonical groups so relocated panes keep accurate search subtitles even if a group is empty. */
export function getPelagoSettingsGroupTitleById(t: Translate = translate): Map<string, string> {
  return new Map(
    PELAGO_SETTINGS_NAV_GROUPS.map((group) => [group.id, t(group.titleKey, group.titleDefault)])
  )
}

export function buildPelagoSettingsNavGroups(
  sections: readonly SettingsNavSection[],
  activeSectionId: string,
  t: Translate = translate
): SettingsNavGroup[] {
  const sectionById = new Map<string, SettingsNavSection>()
  for (const section of sections) {
    if (section.group !== 'repositories' && section.id !== 'setup-guide') {
      sectionById.set(section.id, section)
    }
  }

  const placed = new Set<string>()
  const buckets = new Map<string, SettingsNavSection[]>(
    PELAGO_SETTINGS_NAV_GROUPS.map((group) => [group.id, []])
  )

  for (const group of PELAGO_SETTINGS_NAV_GROUPS) {
    const bucket = buckets.get(group.id)!
    for (const sectionId of group.sectionIds) {
      const section = sectionById.get(sectionId)
      if (section) {
        bucket.push({ ...section, group: group.id })
        placed.add(sectionId)
      }
    }
  }

  // Keep deep-linked relocated panes highlighted while active, plus any future upstream sections.
  for (const section of sectionById.values()) {
    if (placed.has(section.id)) {
      continue
    }
    if (isRelocatedSettingsSection(section.id) && section.id !== activeSectionId) {
      continue
    }
    const targetGroupId = getPelagoGroupIdForSection(section.id)
    buckets.get(targetGroupId)?.push({ ...section, group: targetGroupId })
    placed.add(section.id)
  }

  return PELAGO_SETTINGS_NAV_GROUPS.map((group) => ({
    id: group.id,
    title: t(group.titleKey, group.titleDefault),
    sections: buckets.get(group.id) ?? []
  })).filter((group) => group.sections.length > 0)
}
