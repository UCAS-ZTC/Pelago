// "Approve, and do not ask about this address again": the owner's lasting yes to one address of a saved service.
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoAllowAddressButton({
  effect,
  busy,
  onAllow
}: {
  /** What the answer allows; null when the host does not offer it for this request. */
  effect: string | null
  busy: boolean
  onAllow: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  return effect ? (
    <Button
      type="button"
      size="xs"
      variant="secondary"
      className="h-auto min-h-6 max-w-full whitespace-normal text-left"
      disabled={busy}
      title={effect}
      onClick={onAllow}
    >
      {t('ztc.org.matter.approveAddress', 'Approve, and do not ask about this address again')}
    </Button>
  ) : null
}
