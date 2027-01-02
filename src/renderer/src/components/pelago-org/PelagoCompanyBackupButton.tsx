// Opens the export and import of a company backup for one computer.
import { useState } from 'react'
import { FileJson } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoCompanySnapshotDialog } from './PelagoCompanySnapshotDialog'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function PelagoCompanyBackupButton({
  target,
  size = 'sm',
  disabled = false,
  onImported
}: {
  target: PelagoOrgRpcTarget
  size?: 'sm' | 'icon-xs'
  disabled?: boolean
  onImported: () => Promise<void> | void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const isIcon = size === 'icon-xs'
  const label = isIcon
    ? t('pelago.snapshot.settingsGroupTitle', 'Company Snapshot')
    : t('pelago.snapshot.openBtn', 'Export / Import')
  return (
    <>
      <Button
        type="button"
        size={size}
        variant="outline"
        disabled={disabled}
        title={isIcon ? label : undefined}
        aria-label={isIcon ? label : undefined}
        onClick={() => setOpen(true)}
      >
        <FileJson className={isIcon ? 'size-3' : 'size-3.5'} aria-hidden />
        {isIcon ? null : <span>{label}</span>}
      </Button>
      <PelagoCompanySnapshotDialog
        open={open}
        target={target}
        onOpenChange={setOpen}
        onImported={onImported}
      />
    </>
  )
}
