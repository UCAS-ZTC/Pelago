// Single-source Settings search entries & keywords for Pelago's Quota Bar configurator, shell layout, avatar style & built-in palette.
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

export const PELAGO_SHELL_LAYOUT_KEYWORDS: string[] = [
  'pelago',
  'company desk',
  'classic rail',
  'shell',
  'layout',
  'sidebar',
  'rail',
  '壳层',
  '殼層',
  '布局',
  '佈局'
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
  'archipelago',
  'classic',
  'monochrome',
  'palette',
  'theme',
  '配色',
  '黑白',
  '群岛',
  '群島'
]

export const getPelagoQuotaBarSearchEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('pelago.quotaBar.styleTitle', 'Quota bar style'),
    description: translate(
      'pelago.quotaBar.styleDesc',
      'Choose how the 12-provider model quota strip sits inside Company Desk (dock tray, floating capsule, or compact bar).'
    ),
    keywords: [...PELAGO_QUOTA_STYLE_KEYWORDS]
  },
  {
    title: translate('pelago.statusBarMode.title', 'Model quota status bar'),
    description: translate(
      'pelago.statusBarMode.description',
      'Show remaining quotas for all 12 AI model providers always, only in Projects, or hide behind the sidebar Quotas pill.'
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
      title: translate('pelago.settings.shellLayoutTitle', 'Workspace shell layout'),
      description: translate(
        'pelago.settings.shellLayoutDesc',
        'Company Desk provides a unified 256px employee roster (collapsible to a 64px avatar rail) and single 44px top bar; Classic Rail restores the narrow icon rail.'
      ),
      keywords: [...PELAGO_SHELL_LAYOUT_KEYWORDS]
    },
    {
      title: translate('pelago.settings.avatarStyleTitle', 'Employee avatar style'),
      description: translate(
        'pelago.settings.avatarStyleDesc',
        'Show geometric theme-matched monograms or cartoon mascots. Custom uploaded photos always take priority.'
      ),
      keywords: [...PELAGO_AVATAR_STYLE_KEYWORDS]
    },
    {
      title: translate('pelago.settings.paletteTitle', 'Built-in surface palette'),
      description: translate(
        'pelago.settings.paletteDesc',
        'Choose warm Archipelago surfaces or neutral Classic monochrome when no plugin theme is active.'
      ),
      keywords: [...PELAGO_PALETTE_KEYWORDS]
    }
  ]
)
