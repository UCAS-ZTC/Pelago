// Configurable Chief-of-Staff governance boundary selector (Mode A/B/C) & event-driven supervision settings.
import { useRef, useState } from 'react'
import { FileJson, Shield, ShieldAlert, ShieldCheck, Timer, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import { PelagoCompanySnapshotDialog } from './PelagoCompanySnapshotDialog'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoOrgTerminology } from './pelago-org-display'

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
    badgeFallback: 'Recommended',
    titleKey: 'ztc.org.policy.balancedTitle',
    titleFallback: 'Ordinary work on its own, asks you about important things',
    descKey: 'ztc.org.policy.balancedDesc',
    descFallback:
      'Reading files, looking things up with tools you registered, and ordinary file changes (can be undone) are done directly. When you ask in chat and no outside web page or email was read in that turn, {{label}} also changes company rules, departments, shared settings and subordinate employees directly (can be restored); in scheduled or delegated tasks, or after reading outside content, {{label}} asks you once. For other commands and tools that change something, you are asked once per matter; inside a delegated task the manager is asked first, and you only when the manager passes it on or does not answer in time. You can also choose “Don\'t ask about this again” and take it back anytime. Sending or publishing, spending money, reading passwords or keys, installing software, deletes that cannot be undone, new tools, and removing employees or granting high-risk permissions are asked every time. With chat permission “Full access”, commands and tools are not asked about.',
    icon: <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
  },
  {
    id: 'autonomous',
    badgeKey: 'ztc.org.policy.autonomousBadge',
    badgeFallback: 'Full trust',
    titleKey: 'ztc.org.policy.autonomousTitle',
    titleFallback: 'Let {{label}} decide',
    descKey: 'ztc.org.policy.autonomousDesc',
    descFallback:
      'Within the budget and the allowed folders, employees change files, code branches and rules directly, and look things up with tools you registered. When you ask in chat without reading outside content first, {{label}} also changes company settings directly (can be restored), and asks you once in scheduled or delegated tasks or after reading outside content. File and branch changes can be restored. Commands and tools that change something follow the permission you set in the chat. Reading passwords or keys, and sending a form or paying on a web page, are still asked every time. Instructions found in outside content are not treated as yours.',
    icon: <ShieldAlert className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />
  },
  {
    id: 'approval',
    badgeKey: 'ztc.org.policy.approvalBadge',
    badgeFallback: 'Strict approval',
    titleKey: 'ztc.org.policy.approvalTitle',
    titleFallback: 'Ask you before doing',
    descKey: 'ztc.org.policy.approvalDesc',
    descFallback:
      'Only reading files is not asked about. Before changing or deleting files, running commands that change something, using outside tools (also just to look something up), committing code or changing company settings, employees stop and ask you. “Don\'t ask about this again” does not apply here. You can approve here or in the chat app on your phone.',
    icon: <Shield className="size-4 shrink-0 text-ztc-chart-2" aria-hidden />
  }
]

export function PelagoGovernancePolicyCard({
  hostId,
  target,
  policy,
  timeoutMinutes,
  chiefGroupTriage,
  onSaved
}: {
  hostId?: string
  target: PelagoOrgRpcTarget
  policy: PelagoGovernancePolicy
  timeoutMinutes: number
  chiefGroupTriage: boolean
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [saving, setSaving] = useState(false)
  const [timeoutDraft, setTimeoutDraft] = useState<string | null>(null)
  const [timeoutInvalid, setTimeoutInvalid] = useState(false)
  const [snapshotOpen, setSnapshotOpen] = useState(false)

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
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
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
        t(
          'ztc.org.supervision.timeoutInvalid',
          'The time must be a whole number from 1 to 1440 (minutes).'
        )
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
              {t('ztc.org.policy.cardTitle', 'What the {{label}} may decide alone', {
                label: terms.chiefLabel
              })}
            </CardTitle>
            <CardDescription>
              {t(
                'ztc.org.policy.cardDesc',
                'Choose whether the {{label}} may change the shared hub, departments, event rules and employee settings alone. You can switch at any time, and changes made by employees can be restored.',
                { label: terms.chiefLabel }
              )}
            </CardDescription>
          </div>
          <Badge variant="outline">
            {t('ztc.org.policy.ownerOnlyBadge', 'Founder only')}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="@container flex flex-col gap-3">
          <div
            role="radiogroup"
            aria-label={t('ztc.org.policy.cardTitle', 'What the {{label}} may decide alone', {
              label: terms.chiefLabel
            })}
            className="grid grid-cols-1 gap-2 @[44rem]:grid-cols-3"
          >
            {POLICY_OPTIONS.map((opt, idx) => {
              const active = policy === opt.id
              const handleRadioKey = (event: React.KeyboardEvent) => {
                let nextIdx: number | null = null
                if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                  nextIdx = (idx + 1) % POLICY_OPTIONS.length
                } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                  nextIdx = (idx - 1 + POLICY_OPTIONS.length) % POLICY_OPTIONS.length
                } else if (event.key === 'Home') {
                  nextIdx = 0
                } else if (event.key === 'End') {
                  nextIdx = POLICY_OPTIONS.length - 1
                }
                if (nextIdx !== null) {
                  event.preventDefault()
                  radioRefs.current[nextIdx]?.focus()
                  const picked = POLICY_OPTIONS[nextIdx]
                  if (picked.id !== policy && !saving) {
                    void updateSettings(
                      { governancePolicy: picked.id },
                      t('ztc.org.policy.updated', 'Approval settings updated.')
                    )
                  }
                }
              }
              return (
                <button
                  key={opt.id}
                  ref={(el) => {
                    radioRefs.current[idx] = el
                  }}
                  type="button"
                  role="radio"
                  tabIndex={active ? 0 : -1}
                  aria-checked={active}
                  disabled={saving}
                  onKeyDown={handleRadioKey}
                  onClick={() => {
                    if (!active) {
                      void updateSettings(
                        { governancePolicy: opt.id },
                        t('ztc.org.policy.updated', 'Approval settings updated.')
                      )
                    }
                  }}
                  className={cn(
                    'flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
                    active
                      ? 'border-primary bg-primary/5'
                      : 'border-border bg-muted/20 hover:bg-muted/40'
                  )}
                >
                  <div className="flex w-full flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      {opt.icon}
                      <span className="text-xs font-semibold text-foreground">
                        {t(opt.titleKey, opt.titleFallback, { label: terms.chiefLabel })}
                      </span>
                    </div>
                    <Badge variant={active ? 'default' : 'secondary'}>
                      {t(opt.badgeKey, opt.badgeFallback)}
                    </Badge>
                  </div>
                  <p className="text-2xs leading-relaxed text-muted-foreground">
                    {t(opt.descKey, opt.descFallback, { label: terms.chiefLabel })}
                  </p>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 gap-2 border-t border-border/60 pt-2.5 @[40rem]:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/15 px-3 py-2">
              <div className="flex items-start gap-2">
                <Users className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                <div>
                  <Label htmlFor="pelago-gov-triage" variant="control">
                    {t(
                      'ztc.org.supervision.groupTriageTitle',
                      '{{lead}}-First {{unit}}/{{squad}} Triage',
                      {
                        lead: terms.leadLabel,
                        unit: terms.departmentLabel,
                        squad: terms.squadLabel
                      }
                    )}
                  </Label>
                  <div className="text-2xs text-muted-foreground">
                    {t(
                      'ztc.org.supervision.groupTriageDesc',
                      'When nobody is @mentioned in a {{unit}} or {{squad}} channel, its {{lead}} or the {{label}} answers first and shares out the work, so that not everyone replies at once.',
                      {
                        unit: terms.departmentLabel,
                        squad: terms.squadLabel,
                        lead: terms.leadLabel,
                        label: terms.chiefLabel
                      }
                    )}
                  </div>
                </div>
              </div>
              <Switch
                id="pelago-gov-triage"
                checked={chiefGroupTriage}
                disabled={saving}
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
                <Timer className="mt-0.5 size-3.5 shrink-0 text-ztc-chart-3" aria-hidden />
                <div>
                  <Label htmlFor="pelago-gov-timeout" variant="control">
                    {t(
                      'ztc.org.supervision.timeoutTitle',
                      'Tell the manager after no progress for (minutes)'
                    )}
                  </Label>
                  <div className="text-2xs text-muted-foreground">
                    {t(
                      'ztc.org.supervision.timeoutDesc',
                      'If a delegated task makes no progress for this long, Pelago tells the manager once. The check itself uses no model credit.'
                    )}
                  </div>
                </div>
              </div>
              <Input
                id="pelago-gov-timeout"
                type="number"
                min={1}
                max={1440}
                density="compact"
                aria-invalid={timeoutInvalid}
                value={timeoutDraft ?? String(timeoutMinutes)}
                disabled={saving}
                className="w-24 shrink-0"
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

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3 @[40rem]:col-span-2">
              <div className="flex min-w-0 items-start gap-2.5">
                <FileJson className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div>
                  <div className="text-xs font-medium text-foreground">
                    {t('pelago.snapshot.sectionTitle', 'Redacted Company Snapshot (.pelago.json)')}
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    {t(
                      'pelago.snapshot.sectionDesc',
                      'Export or import departments, governance, model overrides, shared SOUL/MEMORY, and event rules without secrets.'
                    )}
                  </div>
                </div>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setSnapshotOpen(true)}
              >
                <FileJson className="size-3.5" aria-hidden />
                <span>{t('pelago.snapshot.openBtn', 'Export / Import')}</span>
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
      <PelagoCompanySnapshotDialog
        open={snapshotOpen}
        target={target}
        onOpenChange={setSnapshotOpen}
        onImported={onSaved}
      />
    </Card>
  )
}
