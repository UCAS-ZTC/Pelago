// Company backup in Settings: with several computers connected, the owner picks whose company it is about.
import { useState } from 'react'
import { HostCombobox } from '@/components/host-picker/HostCombobox'
import { PelagoCompanyBackupButton } from '@/components/pelago-org/PelagoCompanyBackupButton'
import { usePelagoHostSelection } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'

export function PelagoCompanyBackupSettings(): React.JSX.Element {
  const t = useTranslate()
  const { hosts, hostOptions } = usePelagoHostSelection()
  const [pickedHostId, setPickedHostId] = useState<string>(() => ownBotHost().hostId)
  // A computer that disconnected meanwhile is no longer offered.
  const host = hosts.find((entry) => entry.hostId === pickedHostId) ?? ownBotHost()
  return (
    <div data-settings-row="" className="flex flex-wrap items-center justify-between gap-4 py-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="text-sm font-medium text-foreground">
          {t('pelago.snapshot.sectionTitle', 'Redacted Company Snapshot (.pelago.json)')}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'pelago.snapshot.sectionDesc',
            'Export or import departments, governance, model overrides, shared SOUL/MEMORY, and event rules without secrets.'
          )}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {hostOptions.length > 1 ? (
          <HostCombobox
            value={host.hostId}
            options={hostOptions}
            size="sm"
            className="w-44"
            ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
            onChange={setPickedHostId}
          />
        ) : null}
        <PelagoCompanyBackupButton
          key={host.hostId}
          target={host.target}
          onImported={() => emitBotsChangedWindowEvent(host.hostId)}
        />
      </div>
    </div>
  )
}
