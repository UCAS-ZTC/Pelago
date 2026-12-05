// Configurable Chief-of-Staff governance boundary selector (Mode A/B/C) & event-driven supervision settings.
import { useState } from 'react'
import { Shield, ShieldAlert, ShieldCheck, Timer, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from './pelago-org-client'

type PolicyOption = {
  id: PelagoGovernancePolicy
  badgeKey: string
  badgeFallback: string
  titleKey: string
  titleFallback: string
  descKey: string
  descFallback: string
  icon: React.JSX.Element
}

const POLICY_OPTIONS: readonly PolicyOption[] = [
  {
    id: 'balanced',
    badgeKey: 'ztc.org.policy.balancedBadge',
    badgeFallback: 'Mode A · Recommended',
    titleKey: 'ztc.org.policy.balancedTitle',
    titleFallback: 'Balanced Governance',
    descKey: 'ztc.org.policy.balancedDesc',
    descFallback:
      'Chief updates Shared Hub, non-shell event rules, and subordinates immediately with 1-click audit rollback. Shell commands & auto-creating bots queue for approval.',
    icon: <ShieldCheck className="size-4 text-primary" />
  },
  {
    id: 'autonomous',
    badgeKey: 'ztc.org.policy.autonomousBadge',
    badgeFallback: 'Mode B · Full Trust',
    titleKey: 'ztc.org.policy.autonomousTitle',
    titleFallback: 'Autonomous Chief',
    descKey: 'ztc.org.policy.autonomousDesc',
    descFallback:
      'Chief may configure all rules (including shell commands) and create subordinates directly. Still enforces owner provenance & full audit rollback.',
    icon: <ShieldAlert className="size-4 text-ztc-chart-3" />
  },
  {
    id: 'approval',
    badgeKey: 'ztc.org.policy.approvalBadge',
    badgeFallback: 'Mode C · Strict',
    titleKey: 'ztc.org.policy.approvalTitle',
    titleFallback: 'Owner Approval First',
    descKey: 'ztc.org.policy.approvalDesc',
    descFallback:
      'Every global Shared Hub, Event Rule, or org change proposed by bots waits in the approval queue until you approve with 1 click.',
    icon: <Shield className="size-4 text-ztc-chart-2" />
  }
]

export function PelagoGovernancePolicyCard({
  target,
  policy,
  timeoutMinutes,
  chiefGroupTriage,
  onSaved
}: {
  target: PelagoOrgRpcTarget
  policy: PelagoGovernancePolicy
  timeoutMinutes: number
  chiefGroupTriage: boolean
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const [timeoutDraft, setTimeoutDraft] = useState<string | null>(null)
  const [timeoutInvalid, setTimeoutInvalid] = useState(false)

  const updateSettings = async (
    patch: Parameters<typeof savePelagoGovernanceSettings>[0],
    successMsg: string
  ) => {
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoGovernanceSettings(patch, target)
          await onSaved()
          toast.success(successMsg)
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Save failed.'))
        }
      },
      () => setSaving(false)
    )
  }

  const commitTimeout = () => {
    const raw = timeoutDraft
    if (raw === null) {
      return
    }
    const trimmed = raw.trim()
    const parsed = Number.parseInt(trimmed, 10)
    if (!/^\d+$/.test(trimmed) || !Number.isFinite(parsed) || parsed < 1 || parsed > 1440) {
      setTimeoutInvalid(true)
      toast.error(
        t('ztc.org.supervision.timeoutInvalid', 'Timeout must be between 1 and 1440 minutes.')
      )
      return
    }
    setTimeoutInvalid(false)
    setTimeoutDraft(null)
    if (parsed !== timeoutMinutes) {
      void updateSettings(
        { defaultDelegationTimeoutMinutes: parsed },
        t('ztc.org.supervision.saved', 'Supervision settings saved.')
      )
    }
  }

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>
              {t('ztc.org.policy.cardTitle', 'Chief Governance Boundary & Event Supervision')}
            </CardTitle>
            <CardDescription>
              {t(
                'ztc.org.policy.cardDesc',
                'Control how much configuration autonomy your Chief of Staff holds, plus zero-token delegation supervision defaults.'
              )}
            </CardDescription>
          </div>
          <Badge variant="outline">
            {t('ztc.org.policy.ownerOnlyBadge', 'Owner Configurable')}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3">
          <div
            role="radiogroup"
            aria-label={t(
              'ztc.org.policy.cardTitle',
              'Chief Governance Boundary & Event Supervision'
            )}
            className="grid grid-cols-1 gap-2 md:grid-cols-3"
          >
            {POLICY_OPTIONS.map((opt) => {
              const active = policy === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={saving}
                  onClick={() => {
                    if (!active) {
                      void updateSettings(
                        { governancePolicy: opt.id },
                        t('ztc.org.policy.updated', 'Governance policy updated.')
                      )
                    }
                  }}
                  className={cn(
                    'flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    active
                      ? 'border-primary bg-primary/5'
                      : 'border-border bg-muted/20 hover:bg-muted/40'
                  )}
                >
                  <div className="flex w-full flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      {opt.icon}
                      <span className="text-xs font-semibold text-foreground">
                        {t(opt.titleKey, opt.titleFallback)}
                      </span>
                    </div>
                    <Badge variant={active ? 'default' : 'secondary'}>
                      {t(opt.badgeKey, opt.badgeFallback)}
                    </Badge>
                  </div>
                  <p className="text-2xs leading-relaxed text-muted-foreground">
                    {t(opt.descKey, opt.descFallback)}
                  </p>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 gap-2 border-t border-border/60 pt-2.5 md:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/15 px-3 py-2">
              <div className="flex items-start gap-2">
                <Users className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <div>
                  <div className="text-xs font-medium text-foreground">
                    {t('ztc.org.supervision.groupTriageTitle', 'Chief-First Group Chat Triage')}
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    {t(
                      'ztc.org.supervision.groupTriageDesc',
                      'When no bot is @mentioned in a group chat, route to the Chief of Staff first instead of waking everyone at once.'
                    )}
                  </div>
                </div>
              </div>
              <Switch
                checked={chiefGroupTriage}
                disabled={saving}
                aria-label={t(
                  'ztc.org.supervision.groupTriageTitle',
                  'Chief-First Group Chat Triage'
                )}
                onCheckedChange={(checked) =>
                  void updateSettings(
                    { chiefGroupTriage: checked },
                    t('ztc.org.supervision.saved', 'Supervision settings saved.')
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/15 px-3 py-2">
              <div className="flex items-start gap-2">
                <Timer className="mt-0.5 size-3.5 shrink-0 text-ztc-chart-3" />
                <div>
                  <div className="text-xs font-medium text-foreground">
                    {t('ztc.org.supervision.timeoutTitle', 'Zero-Token Stall Watchdog (min)')}
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    {t(
                      'ztc.org.supervision.timeoutDesc',
                      'Pure-code timer wakes the superior once if a subordinate hangs beyond this duration.'
                    )}
                  </div>
                </div>
              </div>
              <Input
                type="number"
                min={1}
                max={1440}
                density="compact"
                aria-label={t(
                  'ztc.org.supervision.timeoutTitle',
                  'Zero-Token Stall Watchdog (min)'
                )}
                aria-invalid={timeoutInvalid}
                value={timeoutDraft ?? String(timeoutMinutes)}
                disabled={saving}
                className="w-20"
                onChange={(e) => {
                  setTimeoutInvalid(false)
                  setTimeoutDraft(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitTimeout()
                  }
                }}
                onBlur={commitTimeout}
              />
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
