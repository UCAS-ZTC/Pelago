// Settings -> Appearance controls for Pelago's shell layout (Company Desk / Classic Rail) and 3-mode model quota status bar.
import {
  SettingsRow,
  SettingsSegmentedControl
} from '@/components/settings/form-controls/SettingsFormControls'
import { SearchableSetting } from '@/components/settings/section-layout/SearchableSetting'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  setPelagoShellVariant,
  setPelagoStatusBarMode,
  usePelagoShellVariant,
  usePelagoStatusBarMode,
  type PelagoShellVariant,
  type PelagoStatusBarMode
} from './pelago-shell-preferences'

export function PelagoShellLayoutSetting({
  forceVisible
}: {
  forceVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const variant = usePelagoShellVariant()
  const title = t('pelago.settings.shellLayoutTitle', 'Workspace shell layout')
  const description = t(
    'pelago.settings.shellLayoutDesc',
    'Company Desk provides a unified 240px employee roster and single 44px top bar; Classic Rail restores the narrow icon rail.'
  )
  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={['pelago', 'shell', 'company desk', 'classic rail', 'layout', 'sidebar']}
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
  )
}

export function PelagoStatusBarModeSetting(): React.JSX.Element {
  const t = useTranslate()
  const mode = usePelagoStatusBarMode()
  const title = t('pelago.statusBarMode.title', 'Model quota status bar')
  const description = t(
    'pelago.statusBarMode.description',
    'Show remaining quotas for all 12 AI model providers always, only in Projects, or hide behind the sidebar Quotas pill.'
  )
  const handleChange = (next: PelagoStatusBarMode) => {
    setPelagoStatusBarMode(next)
    if (next !== 'hidden' && !useAppStore.getState().statusBarVisible) {
      useAppStore.getState().setStatusBarVisible(true)
    }
  }
  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={['status bar', 'quota', 'usage', 'remaining', 'always', 'projects', 'hidden']}
    >
      <SettingsRow
        label={title}
        description={description}
        control={
          <SettingsSegmentedControl<PelagoStatusBarMode>
            ariaLabel={title}
            value={mode}
            onChange={handleChange}
            options={[
              { value: 'always', label: t('pelago.statusBarMode.always', 'Always show') },
              {
                value: 'projects-only',
                label: t('pelago.statusBarMode.projectsOnly', 'Projects only')
              },
              { value: 'hidden', label: t('pelago.statusBarMode.hidden', 'Hidden') }
            ]}
          />
        }
      />
    </SearchableSetting>
  )
}
