// Inner stateful form for Department/Bot Model Toolbox & Budget overrides (remounted via `key` when props change).
import React, { useId, useState } from 'react'
import { RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import { savePelagoModelPolicy } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import {
  pelagoRoutingModeLabel,
  pelagoTierLabel
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import { filterBotAgentsByPelagoPolicy } from '../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { BOT_AGENTS, type BotAgent } from '../../../../shared/bots/bot-agent-ids'
import {
  PELAGO_ROUTABLE_TIERS,
  PELAGO_ROUTING_MODES,
  type PelagoModelPolicy
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  buildValidatedModelPolicyPayload,
  formatPolicyOverrideRpcError,
  MAX_DAILY_USD,
  MAX_WEEKLY_OR_QUOTA,
  POLICY_INHERIT_VALUE
} from './pelago-model-policy-form-validation'

export function PelagoModelPolicyOverrideForm({
  scope,
  deptId,
  botId,
  initialPolicy,
  hasOverride,
  target,
  disabled,
  onSaved
}: {
  scope: 'department' | 'bot'
  deptId?: string
  botId?: string
  initialPolicy?: PelagoModelPolicy | null
  hasOverride: boolean
  target?: ZtcSharedRuntimeTarget
  disabled?: boolean
  onSaved?: (next: PelagoModelPolicy | null) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const idPrefix = useId()
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [invalidField, setInvalidField] = useState<string | null>(null)
  const [routingMode, setRoutingMode] = useState<string>(
    initialPolicy?.routingMode ?? POLICY_INHERIT_VALUE
  )
  const [maxTier, setMaxTier] = useState<string>(initialPolicy?.maxTier ?? POLICY_INHERIT_VALUE)
  const [externalMaxTier, setExternalMaxTier] = useState<string>(
    initialPolicy?.externalMaxTier ?? POLICY_INHERIT_VALUE
  )
  const [restrictAgents, setRestrictAgents] = useState<boolean>(
    initialPolicy?.allowedAgents !== undefined
  )
  const [allowedAgents, setAllowedAgents] = useState<BotAgent[]>(initialPolicy?.allowedAgents ?? [])
  const enabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const visibleBotAgents = filterBotAgentsByPelagoPolicy(BOT_AGENTS, enabledExternalAgents ?? [], [
    ...(initialPolicy?.allowedAgents ?? []),
    ...allowedAgents
  ])
  const [dailySoftUsd, setDailySoftUsd] = useState(
    initialPolicy?.budget?.dailySoftUsd !== undefined
      ? String(initialPolicy.budget.dailySoftUsd)
      : ''
  )
  const [dailyHardUsd, setDailyHardUsd] = useState(
    initialPolicy?.budget?.dailyHardUsd !== undefined
      ? String(initialPolicy.budget.dailyHardUsd)
      : ''
  )
  const [weeklyHardUsd, setWeeklyHardUsd] = useState(
    initialPolicy?.budget?.weeklyHardUsd !== undefined
      ? String(initialPolicy.budget.weeklyHardUsd)
      : ''
  )
  const [dailyHardQuota, setDailyHardQuota] = useState(
    initialPolicy?.budget?.dailyHardQuotaUnits !== undefined
      ? String(initialPolicy.budget.dailyHardQuotaUnits)
      : ''
  )

  const clearValidation = (): void => {
    if (formError) {
      setFormError(null)
    }
    if (invalidField) {
      setInvalidField(null)
    }
  }

  const toggleAgent = (agent: BotAgent): void => {
    clearValidation()
    setAllowedAgents((prev) =>
      prev.includes(agent) ? prev.filter((item) => item !== agent) : [...prev, agent]
    )
  }

  const handleSave = async (): Promise<void> => {
    const validated = buildValidatedModelPolicyPayload(
      {
        initialPolicy,
        routingMode,
        maxTier,
        externalMaxTier,
        restrictAgents,
        allowedAgents,
        dailySoftUsd,
        dailyHardUsd,
        weeklyHardUsd,
        dailyHardQuota
      },
      t
    )
    if (!validated.ok) {
      setInvalidField(validated.field)
      setFormError(validated.message)
      toast.error(validated.message)
      return
    }
    clearValidation()
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const res = await savePelagoModelPolicy(
            {
              scope,
              ...(deptId ? { deptId } : {}),
              ...(botId ? { botId } : {}),
              policy: validated.payload
            },
            target
          )
          toast.success(t('ztc.modelOverride.saved', 'Model and spending limit saved.'))
          await onSaved?.(res.policy ?? validated.payload)
        } catch (err: unknown) {
          toast.error(
            formatPolicyOverrideRpcError(
              err,
              t,
              t('ztc.modelOverride.saveFailed', 'Could not save model policy override.')
            )
          )
        }
      },
      () => setSaving(false)
    )
  }

  const handleClear = async (): Promise<void> => {
    clearValidation()
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoModelPolicy(
            { scope, ...(deptId ? { deptId } : {}), ...(botId ? { botId } : {}), policy: null },
            target
          )
          toast.success(t('ztc.modelOverride.cleared', 'Reset to follow company/manager default.'))
          await onSaved?.(null)
        } catch (err: unknown) {
          toast.error(
            formatPolicyOverrideRpcError(
              err,
              t,
              t('ztc.modelOverride.clearFailed', 'Could not clear model policy override.')
            )
          )
        }
      },
      () => setSaving(false)
    )
  }

  const busy = saving || Boolean(disabled)
  const onEnterApply = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      if (!busy) {
        void handleSave()
      }
    }
  }

  const budgetInputs = [
    {
      key: 'dsoft',
      label: t('ztc.modelOverride.dailySoftUsd', 'Daily warn ($)'),
      value: dailySoftUsd,
      set: setDailySoftUsd,
      min: '0.01',
      max: MAX_DAILY_USD,
      step: '0.5'
    },
    {
      key: 'dhard',
      label: t('ztc.modelOverride.dailyHardUsd', 'Daily limit ($)'),
      value: dailyHardUsd,
      set: setDailyHardUsd,
      min: '0.01',
      max: MAX_DAILY_USD,
      step: '0.5'
    },
    {
      key: 'whard',
      label: t('ztc.modelOverride.weeklyHardUsd', 'Weekly limit ($)'),
      value: weeklyHardUsd,
      set: setWeeklyHardUsd,
      min: '0.01',
      max: MAX_WEEKLY_OR_QUOTA,
      step: '1'
    },
    {
      key: 'qhard',
      label: t('ztc.modelOverride.dailyHardQuota', 'Daily usage limit (x)'),
      value: dailyHardQuota,
      set: setDailyHardQuota,
      min: '0.1',
      max: MAX_WEEKLY_OR_QUOTA,
      step: '1'
    }
  ]

  return (
    <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${idPrefix}-mode`}>
            {t('ztc.modelOverride.mode', 'Models for sub-agents')}
          </Label>
          <Select disabled={busy} value={routingMode} onValueChange={setRoutingMode}>
            <SelectTrigger id={`${idPrefix}-mode`} size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={POLICY_INHERIT_VALUE}>
                {t('ztc.modelOverride.inheritOpt', 'Follow company default')}
              </SelectItem>
              {PELAGO_ROUTING_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {pelagoRoutingModeLabel(t, m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${idPrefix}-max`}>
            {t('ztc.modelOverride.maxTier', 'Highest tier for sub-agents')}
          </Label>
          <Select disabled={busy} value={maxTier} onValueChange={setMaxTier}>
            <SelectTrigger id={`${idPrefix}-max`} size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={POLICY_INHERIT_VALUE}>
                {t('ztc.modelOverride.inheritOpt', 'Follow company default')}
              </SelectItem>
              {PELAGO_ROUTABLE_TIERS.map((tier) => (
                <SelectItem key={tier} value={tier}>
                  {pelagoTierLabel(t, tier)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${idPrefix}-ext`}>
            {t('ztc.modelOverride.externalCap', 'Cap for messages from others')}
          </Label>
          <Select disabled={busy} value={externalMaxTier} onValueChange={setExternalMaxTier}>
            <SelectTrigger id={`${idPrefix}-ext`} size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={POLICY_INHERIT_VALUE}>
                {t('ztc.modelOverride.inheritOpt', 'Follow company default')}
              </SelectItem>
              {PELAGO_ROUTABLE_TIERS.map((tier) => (
                <SelectItem key={tier} value={tier}>
                  {pelagoTierLabel(t, tier)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2" onKeyDown={onEnterApply}>
        {budgetInputs.map((item) => (
          <div key={item.key} className="space-y-1">
            <Label variant="dialog-muted" htmlFor={`${idPrefix}-${item.key}`}>
              {item.label}
            </Label>
            <Input
              id={`${idPrefix}-${item.key}`}
              density="compact"
              type="number"
              min={item.min}
              max={item.max}
              step={item.step}
              aria-invalid={invalidField === item.key}
              disabled={busy}
              value={item.value}
              placeholder="—"
              onChange={(e) => {
                clearValidation()
                item.set(e.target.value)
              }}
            />
          </div>
        ))}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Checkbox
            id={`${idPrefix}-restrict`}
            disabled={busy}
            checked={restrictAgents}
            onCheckedChange={(checked) => {
              clearValidation()
              setRestrictAgents(checked === true)
            }}
          />
          <Label variant="control" htmlFor={`${idPrefix}-restrict`}>
            {t('ztc.modelOverride.restrictAgents', 'Restrict sources for sub-agents')}
          </Label>
        </div>
        {restrictAgents ? (
          <div className="scrollbar-sleek grid max-h-28 grid-cols-2 gap-1 overflow-y-auto rounded-md border border-border/70 bg-background p-2">
            {visibleBotAgents.map((agent) => {
              const cid = `${idPrefix}-ag-${agent}`
              return (
                <div key={agent} className="flex min-w-0 items-center gap-1.5">
                  <Checkbox
                    id={cid}
                    disabled={busy}
                    checked={allowedAgents.includes(agent)}
                    onCheckedChange={() => toggleAgent(agent)}
                  />
                  <Label variant="control" htmlFor={cid}>
                    <span className="truncate">{tuiAgentDisplayName(agent) ?? agent}</span>
                  </Label>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>

      {formError ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/35 bg-destructive/8 px-2 py-1.5 text-2xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
        >
          {formError}
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy || !hasOverride}
          onClick={() => void handleClear()}
        >
          <RotateCcw className="size-3" aria-hidden="true" />
          {t('ztc.modelOverride.reset', 'Reset to default')}
        </Button>
        <Button type="button" size="xs" disabled={busy} onClick={() => void handleSave()}>
          <Save className="size-3" aria-hidden="true" />
          {t('ztc.modelOverride.apply', 'Apply policy')}
        </Button>
      </div>
    </div>
  )
}
