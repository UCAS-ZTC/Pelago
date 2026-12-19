import { ShieldCheck } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { Badge } from '../../ui/badge'
import { Label } from '../../ui/label'
import { PRIVACY_URL } from '../../../diagnostics/telemetry/telemetry'
import { PrivacyDiagnosticsSection } from './PrivacyDiagnosticsSection'
import { PRIVACY_SETTING_ANCHORS } from './privacy-search'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type PrivacyPaneProps = {
  settings: GlobalSettings
}

export function PrivacyPane(_props: PrivacyPaneProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <SettingsGroup id={PRIVACY_SETTING_ANCHORS.overview}>
      <div
        id={PRIVACY_SETTING_ANCHORS.usageData}
        data-settings-row=""
        className="flex flex-wrap items-start justify-between gap-4 py-2"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-status-success" />
            <Label>{t('pelago.privacy.telemetryDisabledTitle', 'Anonymous usage telemetry')}</Label>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.privacy.telemetryDisabledDescription',
              'Telemetry is permanently disabled at build time in Pelago. Zero usage data is collected or transmitted.'
            )}{' '}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={(event) => openAppHttpLink(PRIVACY_URL, { event })}
            >
              {t('auto.components.settings.PrivacyPane.77410e0566', 'Privacy policy')}
            </button>
          </p>
        </div>
        <Badge variant="outline" className="shrink-0">
          {t('pelago.privacy.telemetryDisabledBadge', 'Disabled at build time')}
        </Badge>
      </div>

      <PrivacyDiagnosticsSection />
    </SettingsGroup>
  )
}
