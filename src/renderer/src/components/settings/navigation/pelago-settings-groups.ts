// Curates Pelago's 5 semantic Settings sidebar groups with collapsible low-frequency IDE items while keeping all 40 panes deep-linkable & searchable.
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
    id: 'company-appearance',
    titleKey: 'pelago.settings.groups.companyAppearance',
    titleDefault: 'Company & Appearance',
    sectionIds: ['general', 'appearance', 'notifications', 'shortcuts']
  },
  {
    id: 'models-quotas',
    titleKey: 'pelago.settings.groups.modelsQuotas',
    titleDefault: 'Models & Quotas',
    sectionIds: ['models', 'agents', 'accounts', 'stats', 'orchestration', 'bots']
  },
  {
    id: 'chat-workspace',
    titleKey: 'pelago.settings.groups.chatWorkspace',
    titleDefault: 'Chat & Workspace',
    sectionIds: [
      'chat',
      'terminal',
      'git',
      'session-history',
      'input',
      'quick-commands',
      'browser',
      'mobile-emulator',
      'floating-workspace',
      'workspace-cleanup'
    ]
  },
  {
    id: 'connections-remote',
    titleKey: 'pelago.settings.groups.connectionsRemote',
    titleDefault: 'Connections & Remote',
    sectionIds: ['servers', 'ssh', 'orca-account', 'voice', 'computer-use']
  },
  {
    id: 'privacy-advanced',
    titleKey: 'pelago.settings.groups.privacyAdvanced',
    titleDefault: 'Privacy & Advanced',
    sectionIds: ['developer-permissions', 'privacy', 'advanced', 'experimental', 'dev']
  }
] as const

/** Low-frequency / IDE-centric panes collapsed behind the sidebar "Advanced options" toggle until expanded, searched, or deep-linked. */
export const PELAGO_SECONDARY_SETTINGS_SECTION_IDS: ReadonlySet<string> = new Set([
  'orchestration',
  'bots',
  'input',
  'quick-commands',
  'browser',
  'mobile-emulator',
  'floating-workspace',
  'workspace-cleanup',
  'voice',
  'computer-use',
  'experimental',
  'dev'
])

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
  'setup-guide': 'company-appearance',
  'mcp-servers': 'connections-remote',
  integrations: 'connections-remote',
  tasks: 'chat-workspace',
  linear: 'connections-remote',
  automations: 'models-quotas',
  artifacts: 'chat-workspace',
  'share-skills': 'models-quotas',
  'shared-links': 'connections-remote',
  plugins: 'privacy-advanced',
  mobile: 'connections-remote'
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

export function isPelagoSecondarySettingsSection(sectionId: string): boolean {
  return PELAGO_SECONDARY_SETTINGS_SECTION_IDS.has(sectionId)
}

export function filterPelagoSettingsSidebarGroups<
  TSection extends { id: string; installStatus?: string },
  TGroup extends { id: string; title: string; sections: TSection[] }
>(
  groups: readonly TGroup[],
  activeSectionId: string,
  showAdvanced: boolean,
  cloudCompatEnabled = false
): { visibleGroups: TGroup[]; hiddenSecondaryCount: number } {
  let hiddenSecondaryCount = 0
  const visibleGroups: TGroup[] = []
  const needsAttention = (status?: string) =>
    status === 'update-available' || status === 'needs-attention'
  for (const group of groups) {
    const sections: TSection[] = []
    for (const section of group.sections) {
      if (section.id === 'setup-guide') {
        continue
      }
      if (
        section.id === 'orca-account' &&
        !cloudCompatEnabled &&
        activeSectionId !== 'orca-account'
      ) {
        continue
      }
      const isHiddenSecondary =
        section.id !== activeSectionId &&
        !needsAttention(section.installStatus) &&
        PELAGO_SECONDARY_SETTINGS_SECTION_IDS.has(section.id)
      if (isHiddenSecondary && !showAdvanced) {
        hiddenSecondaryCount += 1
        continue
      }
      sections.push(section)
    }
    if (sections.length > 0) {
      visibleGroups.push({ ...group, sections })
    }
  }
  return { visibleGroups, hiddenSecondaryCount }
}

export function getPelagoGroupIdForSection(sectionId: string): string {
  const direct = SECTION_TO_GROUP_DEF.get(sectionId)
  if (direct) {
    return direct.id
  }
  if (sectionId.startsWith('bot-')) {
    return 'models-quotas'
  }
  return RELOCATED_FALLBACK_GROUP[sectionId] ?? 'privacy-advanced'
}

/** Returns localized titles for all 5 canonical groups so relocated panes keep accurate search subtitles even if a group is empty. */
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
