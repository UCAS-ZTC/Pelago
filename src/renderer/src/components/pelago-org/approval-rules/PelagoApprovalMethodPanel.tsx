// The upper card of the approval rules: on the left what holds now, on the right the choice and who approves.
import { Check, ChevronRight, Loader2, ShieldCheck } from 'lucide-react'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsSegmentedControl'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoGovernancePolicy } from '../../../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoOrgRpcTarget } from '../pelago-org-client'
import { usePelagoOrgTerminology } from '../pelago-org-display'
import { usePelagoOrgSettingSave } from '../use-pelago-org-setting-save'
import { approvalMethodName, approvalRulesCopy } from './approval-rules-copy'
import { PelagoStallReminderField } from './PelagoStallReminderField'

/** From the freest to the strictest. */
const METHODS = ['autonomous', 'balanced', 'approval'] as const satisfies readonly PelagoGovernancePolicy[]

export function PelagoApprovalMethodPanel({
  hostId,
  target,
  policy,
  timeoutMinutes,
  disabled = false,
  onSaved
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  policy: PelagoGovernancePolicy
  timeoutMinutes: number
  disabled?: boolean
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { chiefLabel } = usePelagoOrgTerminology(undefined, hostId)
  const { saving, save } = usePelagoOrgSettingSave(target, onSaved)
  const copy = approvalRulesCopy(policy, chiefLabel, t)
  const methodLabel = t('pelago.approvalRules.method', 'Approval method')

  return (
    <section
      data-pelago-approval-method={policy}
      aria-label={methodLabel}
      className="@container/method min-w-0 rounded-xl border border-border bg-card pelago-surface-card"
    >
      <div className="grid grid-cols-1 gap-6 p-5 @[46rem]/method:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] @[46rem]/method:gap-0 @[46rem]/method:p-8">
        <div className="min-w-0 space-y-5 @[46rem]/method:pr-8">
          <h2 className="flex items-start gap-2.5 text-base font-semibold text-foreground">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0">{copy.title}</span>
          </h2>
          <ul className="space-y-4">
            {copy.matters.map(({ id, icon: Icon, text }) => (
              <li
                key={id}
                data-approval-matter={id}
                className="flex items-start gap-3 text-sm text-foreground"
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="min-w-0 space-y-5 @[46rem]/method:border-l @[46rem]/method:border-border @[46rem]/method:pl-8">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-foreground">{methodLabel}</h3>
              <Badge variant="outline">
                {t('ztc.org.policy.ownerOnlyBadge', 'Founder only')}
              </Badge>
              {saving ? (
                <Loader2
                  className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
                  aria-label={t('pelago.approvalRules.saving', 'Saving')}
                />
              ) : null}
            </div>
            <SettingsSegmentedControl
              ariaLabel={methodLabel}
              value={policy}
              equalWidth
              options={METHODS.map((method) => ({
                value: method,
                disabled: disabled || saving,
                label: (
                  <span className="inline-flex items-center justify-center gap-1.5">
                    {method === policy ? (
                      <Check className="size-3.5 shrink-0 text-primary" aria-hidden />
                    ) : null}
                    <span>{approvalMethodName(method, t)}</span>
                  </span>
                )
              }))}
              onChange={(method) => {
                if (method !== policy) {
                  void save(
                    { governancePolicy: method },
                    t('ztc.org.policy.updated', 'Approval rules updated.')
                  )
                }
              }}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">{copy.description}</p>
          </div>

          <div className="space-y-4 border-t border-border pt-5">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-foreground">
                {t('pelago.approvalRules.approvers.title', 'Approver')}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">{copy.approvers}</p>
            </div>
            <PelagoStallReminderField
              target={target}
              timeoutMinutes={timeoutMinutes}
              disabled={disabled}
              onSaved={onSaved}
            />
          </div>
        </div>
      </div>

      <Collapsible className="border-t border-border px-5 py-3 @[46rem]/method:px-8">
        <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronRight
            className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            aria-hidden
          />
          <span>{t('pelago.approvalRules.notes', 'Notes')}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="grid grid-cols-1 gap-x-8 gap-y-2.5 pb-2 pt-3 @[46rem]/method:grid-cols-2">
            {copy.notes.map(({ id, text }) => (
              <li key={id} className="text-xs leading-relaxed text-muted-foreground">
                {text}
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
