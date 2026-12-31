// Settings -> Appearance controls for Pelago's avatar style, built-in palette, and model quota card visibility.
import {
  exitPelagoZenMode,
  usePelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitchRow
} from '@/components/settings/form-controls/SettingsFormControls'
import {
  PELAGO_AVATAR_STYLE_KEYWORDS,
  PELAGO_PALETTE_KEYWORDS,
  PELAGO_QUOTA_MODE_KEYWORDS
} from '@/components/settings/appearance/pelago-appearance-search'
import { SearchableSetting } from '@/components/settings/section-layout/SearchableSetting'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  pelagoPaletteToPersistedPalette,
  setPelagoAvatarStyle,
  setPelagoBuiltInPalette,
  usePelagoAvatarStyle,
  usePelagoBuiltInPalette,
  type PelagoAvatarStyle,
  type PelagoBuiltInPalette
} from './pelago-atelier-preferences'
import { setPelagoQuotaVisible, usePelagoQuotaVisible } from './pelago-shell-preferences'

export function PelagoShellLayoutSetting({
  forceVisible
}: {
  forceVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const avatarStyle = usePelagoAvatarStyle()
  const palette = usePelagoBuiltInPalette()
  const avatarTitle = t('pelago.settings.avatarStyleTitle', 'Employee pictures')
  const avatarDesc = t(
    'pelago.settings.avatarStyleDesc',
    'Show the picture chosen when hiring, or the first letter of the name on a colour. A photo you upload is always shown.'
  )
  const paletteTitle = t('pelago.settings.paletteTitle', 'Built-in surface palette')
  const paletteDesc = t(
    'pelago.settings.paletteDesc',
    'Use built-in Nebula Aura (Light / Violet) or neutral Classic monochrome when no plugin theme is active.'
  )
  const handlePaletteChange = (next: PelagoBuiltInPalette): void => {
    const { settings, updateSettings } = useAppStore.getState()
    if (settings) {
      setPelagoBuiltInPalette(next, { persist: false })
      void updateSettings({ appearanceBuiltInPalette: pelagoPaletteToPersistedPalette(next) })
    } else {
      setPelagoBuiltInPalette(next)
    }
  }
  return (
    <>
      <SearchableSetting
        title={avatarTitle}
        description={avatarDesc}
        keywords={PELAGO_AVATAR_STYLE_KEYWORDS}
        forceVisible={forceVisible}
      >
        <SettingsRow
          label={avatarTitle}
          description={avatarDesc}
          control={
            <SettingsSegmentedControl<PelagoAvatarStyle>
              ariaLabel={avatarTitle}
              value={avatarStyle}
              onChange={setPelagoAvatarStyle}
              options={[
                {
                  value: 'monogram',
                  label: t('pelago.settings.avatarMonogram', 'Letter')
                },
                {
                  value: 'mascot',
                  label: t('pelago.settings.avatarMascot', 'Picture')
                }
              ]}
            />
          }
        />
      </SearchableSetting>
      <SearchableSetting
        title={paletteTitle}
        description={paletteDesc}
        keywords={PELAGO_PALETTE_KEYWORDS}
        forceVisible={forceVisible}
      >
        <SettingsRow
          label={paletteTitle}
          description={paletteDesc}
          control={
            <SettingsSegmentedControl<PelagoBuiltInPalette>
              ariaLabel={paletteTitle}
              value={palette}
              onChange={handlePaletteChange}
              options={[
                {
                  value: 'archipelago',
                  label: t('pelago.settings.paletteArchipelago', 'Nebula Aura')
                },
                {
                  value: 'classic',
                  label: t('pelago.settings.paletteClassic', 'Classic')
                }
              ]}
            />
          }
        />
      </SearchableSetting>
    </>
  )
}

export function PelagoStatusBarModeSetting(): React.JSX.Element {
  const t = useTranslate()
  const experienceMode = usePelagoExperienceMode()
  const quotaVisible = usePelagoQuotaVisible()
  const storeVisible = useAppStore((s) => s.statusBarVisible)
  const checked = storeVisible && quotaVisible

  const title = t('pelago.quotaCard.settingTitle', 'Show model quota')
  const description = t(
    'pelago.quotaCard.settingDesc',
    'Show the compact model quota card at the bottom of the left sidebar.'
  )

  const handleToggle = () => {
    const next = !checked
    if (next && experienceMode === 'zen') {
      exitPelagoZenMode()
    }
    setPelagoQuotaVisible(next)
  }

  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={PELAGO_QUOTA_MODE_KEYWORDS}
    >
      <SettingsSwitchRow
        label={title}
        description={description}
        checked={checked}
        onChange={handleToggle}
      />
    </SearchableSetting>
  )
}
