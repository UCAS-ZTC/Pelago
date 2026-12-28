// Clean Settings -> Advanced card opening the Zero-Privilege Troubleshooting Assistant & Sanitized Bundle Export.
import { FileDown, ShieldCheck } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openPelagoSupportAssistant } from './pelago-support-events'

export function PelagoSupportSettingsCard(): React.JSX.Element {
  const t = useTranslate()
  const isWebClient = isWebClientLocation()

  if (isWebClient) {
    return (
      <div className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
        {t(
          'pelago.support.webUnsupported',
          'Troubleshooting Assistant & local diagnostic export are available in the Pelago desktop app.'
        )}
      </div>
    )
  }

  return (
    <div
      data-settings-row=""
      className="flex flex-wrap items-center justify-between gap-4 py-2"
    >
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium text-foreground">
          {t(
            'pelago.support.settingsRowTitle',
            'Troubleshooting assistant & diagnostic bundle'
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'pelago.support.settingsRowDesc',
            'The chat lasts 30 minutes, is not written to disk and cannot act on your computer. Keys are blocked before sending. You choose what goes into the diagnostic bundle.'
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => openPelagoSupportAssistant('chat')}
        >
          <ShieldCheck className="size-3.5" aria-hidden />
          <span>{t('pelago.support.openAssistantBtn', 'Open Assistant')}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => openPelagoSupportAssistant('bundle')}
        >
          <FileDown className="size-3.5" aria-hidden />
          <span>{t('pelago.support.exportDiagnosticsBtn', 'Export Diagnostics')}</span>
        </Button>
      </div>
    </div>
  )
}
