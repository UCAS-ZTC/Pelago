// Company-wide aggregate budget guardrails form (daily soft/hard USD, weekly hard USD, daily hard quota).
import React, { useId, useState } from 'react'
import { Shield, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoModelBudget,
  PelagoModelPolicy
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'

const MAX_COMPANY_DAILY_USD = 100_000
const MAX_COMPANY_WEEKLY_OR_QUOTA = 1_000_000

function parseOptionalCap(
  raw: string,
  max: number
): { ok: true; value: number | undefined } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, value: undefined }
  }
  const n = Number(trimmed)
  if (!Number.isFinite(n) || n <= 0 || n > max) {
    return { ok: false }
  }
  return { ok: true, value: n }
}

function CompanyBudgetFormInner({
  initialBudget,
  readOnly,
  onSave
}: {
  initialBudget?: PelagoModelBudget
  readOnly: boolean
  onSave: (budget: PelagoModelBudget | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  const idPrefix = useId()
  const [dailySoft, setDailySoft] = useState(
    initialBudget?.dailySoftUsd !== undefined ? String(initialBudget.dailySoftUsd) : ''
  )
  const [dailyHard, setDailyHard] = useState(
    initialBudget?.dailyHardUsd !== undefined ? String(initialBudget.dailyHardUsd) : ''
  )
  const [weeklyHard, setWeeklyHard] = useState(
    initialBudget?.weeklyHardUsd !== undefined ? String(initialBudget.weeklyHardUsd) : ''
  )
  const [dailyQuota, setDailyQuota] = useState(
    initialBudget?.dailyHardQuotaUnits !== undefined
      ? String(initialBudget.dailyHardQuotaUnits)
      : ''
  )

  const handleSave = () => {
    const ds = parseOptionalCap(dailySoft, MAX_COMPANY_DAILY_USD)
    const dh = parseOptionalCap(dailyHard, MAX_COMPANY_DAILY_USD)
    const wh = parseOptionalCap(weeklyHard, MAX_COMPANY_WEEKLY_OR_QUOTA)
    const dq = parseOptionalCap(dailyQuota, MAX_COMPANY_WEEKLY_OR_QUOTA)
    if (!ds.ok || !dh.ok || !wh.ok || !dq.ok) {
      toast.error(
        t('ztc.modelRegistry.companyBudgetInvalid', 'Budget caps must be positive finite numbers.')
      )
      return
    }
    if (ds.value !== undefined && dh.value !== undefined && ds.value > dh.value) {
      toast.error(
        t(
          'ztc.modelRegistry.companyBudgetSoftGtHard',
          'The daily reminder amount must not be higher than the daily limit.'
        )
      )
      return
    }
    if (dh.value !== undefined && wh.value !== undefined && dh.value > wh.value) {
      toast.error(
        t(
          'ztc.modelRegistry.companyBudgetDailyGtWeekly',
          'Daily hard cap must be less than or equal to weekly hard cap.'
        )
      )
      return
    }
    const next: PelagoModelBudget = {}
    if (ds.value !== undefined) {
      next.dailySoftUsd = ds.value
    }
    if (dh.value !== undefined) {
      next.dailyHardUsd = dh.value
    }
    if (wh.value !== undefined) {
      next.weeklyHardUsd = wh.value
    }
    if (dq.value !== undefined) {
      next.dailyHardQuotaUnits = dq.value
    }
    // Preserve optional advanced soft caps not exposed in this compact form, clamped to new hard caps.
    if (initialBudget?.weeklySoftUsd !== undefined) {
      next.weeklySoftUsd =
        wh.value !== undefined
          ? Math.min(initialBudget.weeklySoftUsd, wh.value)
          : initialBudget.weeklySoftUsd
    }
    if (initialBudget?.dailySoftQuotaUnits !== undefined) {
      next.dailySoftQuotaUnits =
        dq.value !== undefined
          ? Math.min(initialBudget.dailySoftQuotaUnits, dq.value)
          : initialBudget.dailySoftQuotaUnits
    }
    onSave(Object.keys(next).length > 0 ? next : undefined)
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-muted/15 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Shield className="size-3.5 text-primary" aria-hidden />
          <span className="font-medium text-foreground">
            {t('ztc.modelRegistry.companyBudgetTitle', 'Company Aggregate Budget Guardrails')}
          </span>
          <span className="text-3xs text-muted-foreground">
            {t(
              'ztc.modelRegistry.companyBudgetHint',
              'Counts all employees together. When the limit is reached, chats, workflows and outside programs that use the Model Routing Center stop.'
            )}
          </span>
        </div>
        {!readOnly ? (
          <Button type="button" size="xs" variant="outline" onClick={handleSave}>
            <Save className="size-3" aria-hidden />
            {t('ztc.modelRegistry.companyBudgetSave', 'Save Caps')}
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2 @[36rem]/team-pane:grid-cols-4">
        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${idPrefix}-ds`}>
            {t('ztc.modelRegistry.dailySoftUsd', 'Daily soft warn ($)')}
          </Label>
          <Input
            id={`${idPrefix}-ds`}
            density="compact"
            type="number"
            min="0"
            step="0.5"
            disabled={readOnly}
            value={dailySoft}
            placeholder="—"
            onChange={(e) => setDailySoft(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${idPrefix}-dh`}>
            {t('ztc.modelRegistry.dailyHardUsd', 'Daily hard cap ($)')}
          </Label>
          <Input
            id={`${idPrefix}-dh`}
            density="compact"
            type="number"
            min="0"
            step="0.5"
            disabled={readOnly}
            value={dailyHard}
            placeholder="—"
            onChange={(e) => setDailyHard(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${idPrefix}-wh`}>
            {t('ztc.modelRegistry.weeklyHardUsd', 'Weekly hard cap ($)')}
          </Label>
          <Input
            id={`${idPrefix}-wh`}
            density="compact"
            type="number"
            min="0"
            step="1"
            disabled={readOnly}
            value={weeklyHard}
            placeholder="—"
            onChange={(e) => setWeeklyHard(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label
            variant="dialog-muted"
            htmlFor={`${idPrefix}-dq`}
            title={t(
              'ztc.modelRegistry.dailyHardQuotaHint',
              'Weighted request units across Pelago Direct, Model Routing Center API, and subscription calls (excludes free local models).'
            )}
          >
            {t('ztc.modelRegistry.dailyHardQuota', 'Daily hard quota (u)')}
          </Label>
          <Input
            id={`${idPrefix}-dq`}
            density="compact"
            type="number"
            min="0"
            step="1"
            disabled={readOnly}
            value={dailyQuota}
            placeholder="—"
            onChange={(e) => setDailyQuota(e.target.value)}
          />
        </div>
      </div>
    </div>
  )
}

export function PelagoCompanyBudgetCard({
  policy,
  readOnly,
  onUpdate
}: {
  policy: PelagoModelPolicy
  readOnly: boolean
  onUpdate: (patch: Partial<PelagoModelPolicy>) => void
}): React.JSX.Element {
  const key = JSON.stringify(policy.budget ?? null)
  return (
    <CompanyBudgetFormInner
      key={key}
      initialBudget={policy.budget}
      readOnly={readOnly}
      onSave={(budget) => onUpdate({ budget })}
    />
  )
}
