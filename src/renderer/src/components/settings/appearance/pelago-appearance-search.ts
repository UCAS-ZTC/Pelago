// Single-source Settings search entries & keywords for Pelago's model quota toggle, avatar style & built-in palette.
import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { SettingsSearchEntry } from '../search/settings-search'

export const PELAGO_QUOTA_MODE_KEYWORDS: string[] = [
  'quota',
  'model quota',
  'status bar',
  'usage',
  'remaining',
  'providers',
  'show',
  'hidden',
  'hide',
  'sidebar',
  '状态栏',
  '狀態列',
  '模型额度',
  '模型額度',
  '显示模型额度',
  '顯示模型額度',
  '额度',
  '額度',
  '隐藏',
  '隱藏'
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
    title: translate('pelago.quotaCard.settingTitle', 'Show model quota'),
    description: translate(
      'pelago.quotaCard.settingDesc',
      'Show the compact model quota card at the bottom of the left sidebar.'
    ),
    keywords: [...PELAGO_QUOTA_MODE_KEYWORDS]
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
