// The one sheet on which the owner lets an employee save a tool: what it is, where the password goes, who may use it.
import { AlertTriangle, Check, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useActionSettleGuard, type ActionSettleGuard } from '@/hooks/use-action-settle-guard'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  companyToolFacts,
  companyToolKindWords,
  type CompanyToolFact
} from '@/lib/company-tool/company-tool-words'
import type { Translate } from '@/i18n/use-translate'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import { PELAGO_KEPT_SECRET_REFS_IN_TEXT } from '../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCompanyToolRequest } from '../../../../shared/ztc-bots/pelago-company-tool-request'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { CompanyToolAsk } from './pelago-company-tool-ask'
import { formatGovernanceDateTime } from './pelago-governance-format'

function sheetFacts(request: PelagoCompanyToolRequest, t: Translate): CompanyToolFact[] {
  const { draft, forWhomNames, secretGoesTo, command } = request
  const facts: CompanyToolFact[] = [
    { label: t('pelago.companyTool.sheet.what', 'What it is'), value: companyToolKindWords(draft.kind, t) },
    ...(request.changes && request.changes.name !== draft.name
      ? [{ label: t('pelago.companyTool.sheet.newName', 'New name'), value: draft.name }]
      : []),
    ...companyToolFacts(draft, t, command)
  ]
  const holdsCode = JSON.stringify(draft).search(PELAGO_KEPT_SECRET_REFS_IN_TEXT) !== -1
  if (secretGoesTo) {
    facts.push({
      label: t('pelago.companyTool.sheet.secret', 'Password'),
      value: t('pelago.companyTool.sheet.secretGoesTo', 'Is sent to {{host}} only', {
        host: secretGoesTo
      })
    })
  } else if (holdsCode) {
    facts.push({
      label: t('pelago.companyTool.sheet.secret', 'Password'),
      value: t('pelago.companyTool.sheet.secretToProgram', 'Is given to this program on this computer only')
    })
  }
  facts.push({
    label: t('pelago.companyTool.sheet.who', 'Who may use it'),
    value:
      draft.forWhom.who === 'everyone'
        ? t('pelago.companyTool.sheet.everyone', 'All employees, also those hired later')
        : forWhomNames.join(', ')
  })
  if (draft.kind !== 'tool_server') {
    const isFree = draft.kind === 'computer' ? draft.use === 'free' : draft.withoutAsking
    facts.push({
      label: t('pelago.companyTool.sheet.asks', 'Asks you'),
      value: isFree
        ? t('pelago.companyTool.sheet.asksNever', 'No, employees use it without asking')
        : draft.kind === 'computer'
          ? t('pelago.companyTool.sheet.asksOnce', 'Once before something is changed; looking is free')
          : t('pelago.companyTool.sheet.asksSend', 'Before something is sent')
    })
  }
  if (draft.howToUse) {
    facts.push({ label: t('pelago.companyTool.sheet.how', 'How to use it'), value: draft.howToUse })
  }
  return facts
}

export function PelagoCompanyToolSheet({
  item,
  ask,
  rootRef,
  busyDecision,
  settleGuard: externalGuard,
  onDecide
}: {
  item: PelagoGovernanceProposalRecord
  ask: CompanyToolAsk
  rootRef: React.Ref<HTMLDivElement>
  busyDecision: 'approved' | 'rejected' | null
  settleGuard?: ActionSettleGuard
  onDecide: (decision: 'approved' | 'rejected') => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const busy = busyDecision !== null
  const ownGuard = useActionSettleGuard({
    resetKey: item.proposalId,
    enabled: !busy && !externalGuard
  })
  const settleGuard = externalGuard ?? ownGuard
  const { request } = ask
  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={ask.headline}
      data-pelago-proposal-id={item.proposalId}
      data-pelago-approval-kind="company_tool"
      className="flex min-w-0 shrink-0 flex-col gap-2 overflow-hidden rounded-lg border border-border bg-muted/20 p-2.5"
    >
      <div className="min-w-0">
        <div className="min-w-0 break-words text-sm font-semibold text-foreground">{ask.headline}</div>
        <div className="mt-0.5 text-2xs text-muted-foreground tabular-nums">
          {t('pelago.companyTool.sheet.from', 'From {{name}}', {
            name: proposalActorWords(item.actorBotName)
          })}
          {' \u00b7 '}
          {formatGovernanceDateTime(item.createdAt, locale)}
        </div>
      </div>
      {request.unknownHost ? (
        <p
          role="alert"
          className="flex items-start gap-1.5 rounded-md border border-status-warning-border bg-status-warning-background px-2.5 py-2 text-xs text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
          <span className="min-w-0 break-words">
            {t(
              'pelago.companyTool.sheet.unknownHost',
              'The address {{host}} was not in what you pasted. Check it before you agree: your password is sent there.',
              { host: request.secretGoesTo ?? '' }
            )}
          </span>
        </p>
      ) : null}
      <dl className="flex min-w-0 flex-col gap-1">
        {sheetFacts(request, t).map(({ label, value, isCode }) => (
          <div key={label} className="flex min-w-0 gap-2 text-xs">
            <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
            <dd
              className={
                isCode
                  ? 'min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-2xs text-foreground'
                  : 'min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground'
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="xs"
          disabled={busy}
          aria-disabled={settleGuard.guarded || undefined}
          data-action-guarded={settleGuard.guarded ? 'true' : undefined}
          data-action-blocked={settleGuard.blockedFeedback ? 'true' : undefined}
          onKeyDown={settleGuard.guardKeyDown}
          onClick={settleGuard.guardClick(() => onDecide('approved'))}
        >
          {busyDecision === 'approved' ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Check className="size-3" aria-hidden />
          )}
          {ask.approve}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          aria-disabled={settleGuard.guarded || undefined}
          data-action-guarded={settleGuard.guarded ? 'true' : undefined}
          data-action-blocked={settleGuard.blockedFeedback ? 'true' : undefined}
          onKeyDown={settleGuard.guardKeyDown}
          onClick={settleGuard.guardClick(() => onDecide('rejected'))}
        >
          {busyDecision === 'rejected' ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <X className="size-3" aria-hidden />
          )}
          {ask.reject}
        </Button>
      </div>
    </div>
  )
}
