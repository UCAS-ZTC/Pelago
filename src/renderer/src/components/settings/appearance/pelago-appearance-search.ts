// Single-source Settings search entries & keywords for Pelago's Quota Bar configurator, avatar style & built-in palette.
import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { SettingsSearchEntry } from '../search/settings-search'

export const PELAGO_QUOTA_STYLE_KEYWORDS: string[] = [
  'quota',
  'dock',
  'floating',
  'capsule',
  'compact',
  'style',
  'status bar',
  '额度',
  '額度',
  '形态',
  '形態',
  '胶囊',
  '膠囊',
  '悬浮',
  '懸浮',
  '紧凑',
  '緊湊',
  '状态栏',
  '狀態列'
]

export const PELAGO_QUOTA_MODE_KEYWORDS: string[] = [
  'quota',
  'status bar',
  'usage',
  'remaining',
  'providers',
  'always',
  'projects',
  'hidden',
  'hide',
  '状态栏',
  '狀態列',
  '模型额度',
  '模型額度',
  '额度',
  '額度',
  '底部',
  '隐藏',
  '隱藏',
  '始终显示',
  '始終顯示'
]

export const PELAGO_QUOTA_QUIET_KEYWORDS: string[] = [
  'quiet',
  'idle',
  'ssh',
  'noise',
  'all clear',
  'local',
  'dock',
  'status bar',
  '折叠',
  '摺疊',
  '空闲',
  '空閒',
  '噪点',
  '噪點'
]

export const PELAGO_AVATAR_STYLE_KEYWORDS: string[] = [
  'pelago',
  'avatar',
  'monogram',
  'mascot',
  'octopus',
  'employee',
  'badge',
  '头像',
  '頭像',
  '几何徽章',
  '幾何徽章',
  '卡通'
]

export const PELAGO_PALETTE_KEYWORDS: string[] = [
  'pelago',
  'nebula',
  'aura',
  'violet',
  'archipelago',
  'classic',
  'monochrome',
  'palette',
  'theme',
  '配色',
  '黑白',
  '默认主题'
]

export const getPelagoQuotaBarSearchEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('pelago.quotaBar.styleTitle', 'Quota bar style'),
    description: translate(
      'pelago.quotaBar.styleDescStandalone',
      'Choose how the Company Desk status bar sits along the bottom (dock tray, floating capsule, or compact bar). External provider quotas appear once you enable external CLI agents in Settings → Agents.'
    ),
    keywords: [...PELAGO_QUOTA_STYLE_KEYWORDS]
  },
  {
    title: translate('pelago.statusBarMode.title', 'Model quota status bar'),
    description: translate(
      'pelago.statusBarMode.descriptionStandalone',
      'Show the bottom status bar always, only in Projects, or hide it. External provider quotas and the sidebar Quotas pill appear once external CLI agents are enabled in Settings → Agents.'
    ),
    keywords: [...PELAGO_QUOTA_MODE_KEYWORDS]
  },
  {
    title: translate('pelago.quotaBar.quietTitle', 'Collapse idle status items'),
    description: translate(
      'pelago.quotaBar.quietDesc',
      'Hide local host and idle all-clear badges in Dock mode when nothing needs your attention.'
    ),
    keywords: [...PELAGO_QUOTA_QUIET_KEYWORDS]
  }
])

export const getPelagoShellAppearanceSearchEntries = createLocalizedCatalog(
  (): SettingsSearchEntry[] => [
    {
      title: translate('pelago.settings.avatarStyleTitle', 'Employee pictures'),
      description: translate(
        'pelago.settings.avatarStyleDesc',
        'Show the picture chosen when hiring, or the first letter of the name on a colour. A photo you upload is always shown.'
      ),
      keywords: [...PELAGO_AVATAR_STYLE_KEYWORDS]
    },
    {
      title: translate('pelago.settings.paletteTitle', 'Built-in surface palette'),
      description: translate(
        'pelago.settings.paletteDesc',
        'Use built-in Nebula Aura (Light / Violet) or neutral Classic monochrome when no plugin theme is active.'
      ),
      keywords: [...PELAGO_PALETTE_KEYWORDS]
    }
  ]
)
