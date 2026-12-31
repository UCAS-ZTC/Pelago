// Reusable verification verdict badge for Live Cards, Shared Brain facts, and Evidence Drawer.
import { AlertCircle, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoVerificationVerdict } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export function PelagoVerificationBadge({
  verdict,
  groundedCount,
  totalClaims,
  label,
  onClick,
  className
}: {
  verdict: PelagoVerificationVerdict
  groundedCount?: number
  totalClaims?: number
  label?: string
  onClick?: (event: React.MouseEvent) => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const variant =
    verdict === 'verified'
      ? 'success'
      : verdict === 'partial'
        ? 'warning'
        : verdict === 'ungrounded'
          ? 'destructive'
          : 'secondary'
  const Icon =
    verdict === 'verified'
      ? ShieldCheck
      : verdict === 'partial'
        ? ShieldAlert
        : verdict === 'ungrounded'
          ? AlertCircle
          : CheckCircle2

  const ratio =
    groundedCount !== undefined && totalClaims !== undefined
      ? ` ${verdict === 'ungrounded' ? totalClaims - groundedCount : groundedCount}/${totalClaims}`
      : ''
  const text =
    label ??
    (verdict === 'verified'
      ? t('pelago.evidence.badgeVerified', 'Verified{{ratio}}', { ratio })
      : verdict === 'partial'
        ? t('pelago.evidence.badgePartial', 'Partial{{ratio}}', { ratio })
        : verdict === 'ungrounded'
          ? t('pelago.evidence.badgeUngrounded', 'Not in the source{{ratio}}', { ratio })
          : t('pelago.evidence.badgeUnverified', 'Unverified'))

  const badge = (
    <Badge variant={variant} className={className}>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="tabular-nums">{text}</span>
    </Badge>
  )

  if (!onClick) {
    return badge
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {badge}
    </button>
  )
}
