// Settings -> Appearance controls for Pelago's shell layout (Company Desk / Classic Rail) and 3-mode model quota status bar.
import {
  SettingsRow,
  SettingsSegmentedControl
} from '@/components/settings/form-controls/SettingsFormControls'
import {
  PELAGO_AVATAR_STYLE_KEYWORDS,
  PELAGO_PALETTE_KEYWORDS,
  PELAGO_SHELL_LAYOUT_KEYWORDS
} from '@/components/settings/appearance/pelago-appearance-search'
import { SearchableSetting } from '@/components/settings/section-layout/SearchableSetting'
import { useTranslate } from '@/i18n/use-translate'
import {
  setPelagoAvatarStyle,
  setPelagoBuiltInPalette,
  usePelagoAvatarStyle,
  usePelagoBuiltInPalette,
  type PelagoAvatarStyle,
  type PelagoBuiltInPalette
} from './pelago-atelier-preferences'
import { PelagoQuotaBarConfigurator } from './PelagoQuotaBarConfigurator'
import {
  setPelagoShellVariant,
  usePelagoShellVariant,
  type PelagoShellVariant
} from './pelago-shell-preferences'

export function PelagoShellLayoutSetting({
  forceVisible
}: {
  forceVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const variant = usePelagoShellVariant()
  const avatarStyle = usePelagoAvatarStyle()
  const palette = usePelagoBuiltInPalette()
  const title = t('pelago.settings.shellLayoutTitle', 'Workspace shell layout')
  const description = t(
    'pelago.settings.shellLayoutDesc',
    'Company Desk provides a unified 256px employee roster (collapsible to a 64px avatar rail) and single 44px top bar; Classic Rail restores the narrow icon rail.'
  )
  const avatarTitle = t('pelago.settings.avatarStyleTitle', 'Employee avatar style')
  const avatarDesc = t(
    'pelago.settings.avatarStyleDesc',
    'Show geometric theme-matched monograms or cartoon mascots. Custom uploaded photos always take priority.'
  )
  const paletteTitle = t('pelago.settings.paletteTitle', 'Built-in surface palette')
  const paletteDesc = t(
    'pelago.settings.paletteDesc',
    'Choose warm Archipelago surfaces or neutral Classic monochrome when no plugin theme is active.'
  )
  return (
    <>
      <SearchableSetting
        title={title}
        description={description}
        keywords={PELAGO_SHELL_LAYOUT_KEYWORDS}
        forceVisible={forceVisible}
      >
        <SettingsRow
          label={title}
          description={description}
          control={
            <SettingsSegmentedControl<PelagoShellVariant>
              ariaLabel={title}
              value={variant}
              onChange={setPelagoShellVariant}
              options={[
                {
                  value: 'company-desk',
                  label: t('pelago.settings.shellCompanyDesk', 'Company Desk')
                },
                {
                  value: 'classic-rail',
                  label: t('pelago.settings.shellClassicRail', 'Classic Rail')
                }
              ]}
            />
          }
        />
      </SearchableSetting>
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
                  label: t('pelago.settings.avatarMonogram', 'Monogram')
                },
                {
                  value: 'mascot',
                  label: t('pelago.settings.avatarMascot', 'Mascot')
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
              onChange={setPelagoBuiltInPalette}
              options={[
                {
                  value: 'archipelago',
                  label: t('pelago.settings.paletteArchipelago', 'Archipelago')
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
  return <PelagoQuotaBarConfigurator />
}
