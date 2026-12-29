// What the owner reads after answering an approval request, the same on Home and in the chat.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoApprovalScope } from './pelago-org-client'

export function approvalDecidedWords(
  answer: {
    decision: 'approved' | 'rejected'
    scope?: PelagoApprovalScope
    /** A workflow gate and a company tool have their own words. */
    gate: { approvedToast: string; rejectedToast: string } | null
  },
  t: Translate
): string {
  const { decision, scope, gate } = answer
  if (gate) {
    return decision === 'approved' ? gate.approvedToast : gate.rejectedToast
  }
  if (decision === 'rejected') {
    return t('ztc.org.proposals.rejectedToast', 'Approval request rejected.')
  }
  if (scope === 'for_good' || scope === 'address') {
    return t(
      'pelago.standing.approvedToast',
      'Approved. You will not be asked about this kind of thing again.'
    )
  }
  return scope === 'matter'
    ? t('ztc.org.matter.approvedToast', 'Approved for the whole matter.')
    : t('ztc.org.proposals.approvedToast', 'Approved. It is being carried out.')
}
