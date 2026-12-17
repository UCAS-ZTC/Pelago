import { Monitor, ShieldCheck } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '../../ui/badge'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { COMPUTER_USE_SETTINGS_TARGET_ID } from './computer-use-search'

type SettingsWithComputerUse = GlobalSettings & { computerUseEnabled?: boolean }

export function resolveLocalComputerUseEnabled(
  settings: GlobalSettings | null,
  platform: NodeJS.Platform | null
): boolean {
  const raw = (settings as SettingsWithComputerUse | null)?.computerUseEnabled
  if (typeof raw === 'boolean') {
    return raw
  }
  return platform === null || platform === 'darwin'
}

export function ComputerUseLocalControlCard({
  platform
}: {
  platform: NodeJS.Platform | null
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const isMac = platform === null || platform === 'darwin'
  const enabled = resolveLocalComputerUseEnabled(settings, platform)

  const handleToggle = (): void => {
    const next = !enabled
    void updateSettings({ computerUseEnabled: next } as Partial<GlobalSettings>)
    if (next) {
      useAppStore.getState().recordFeatureInteraction('computer-use-setup')
    }
  }

  const platformLabel =
    platform === 'win32'
      ? t('pelago.computerUse.platformWindows', 'Windows desktop UI automation')
      : platform === 'linux'
        ? t('pelago.computerUse.platformLinux', 'Linux desktop automation')
        : t('pelago.computerUse.platformMac', 'macOS local desktop control')

  return (
    <SettingsGroup id={COMPUTER_USE_SETTINGS_TARGET_ID}>
      <div className="flex flex-wrap items-start justify-between gap-4 py-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            {isMac ? <ShieldCheck className="size-4" /> : <Monitor className="size-4" />}
            <span>
              {t('pelago.computerUse.localControlTitle', 'Local Computer Use')}
            </span>
            <Badge
              variant="outline"
              className={
                enabled
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-muted text-muted-foreground'
              }
            >
              {enabled
                ? t('pelago.computerUse.statusEnabled', 'Enabled')
                : t('pelago.computerUse.statusDisabled', 'Disabled')}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {isMac
              ? t(
                  'pelago.computerUse.macMasterDesc',
                  'Master switch for local desktop inspection and automation on this Mac.'
                )
              : t(
                  'pelago.computerUse.nonMacMasterDesc',
                  '{{platform}} has no OS privacy prompt; keep this off unless you explicitly allow local agents to operate desktop windows. Isolated bot CLI sessions are always blocked.',
                  { platform: platformLabel }
                )}
          </p>
        </div>
      </div>

      <SettingsSwitchRow
        label={t('pelago.computerUse.enableLabel', 'Enable local Computer Use')}
        description={
          enabled
            ? t(
                'pelago.computerUse.enableDescOn',
                'Authorized local owner sessions may inspect and control desktop windows.'
              )
            : t(
                'pelago.computerUse.enableDescOff',
                'All desktop-control RPC actions are blocked until you turn this switch on.'
              )
        }
        checked={enabled}
        onChange={handleToggle}
      />
    </SettingsGroup>
  )
}
