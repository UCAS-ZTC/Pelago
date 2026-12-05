// Right-side Sheet Inspector for a selected Bot inside the Company Pyramid Org Chart.
import { useState } from 'react'
import { Crown, Loader2, MessageSquare, Pause, Play, Send } from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { openBotHomeTab, updateBot } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import { resolveEffectiveManager } from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import type {
  PelagoBotAuthority,
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { listSubtreeBotIds, normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../../shared/ztc-bots/pelago-org-tree-validation'
import { cleanBotAuthorityOverrides, PelagoOrgBotAuthorityList } from './PelagoOrgBotAuthorityList'
import { PelagoModelPolicyOverrideSection } from './PelagoModelPolicyOverrideSection'
import {
  assignPelagoBotOrg,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'
import { roleDisplayLabel } from './pelago-org-display'

const AUTO_VALUE = '__auto__'
const NONE_DEPT = '__none__'

export function PelagoOrgBotInspector({
  bot,
  bots,
  departments,
  policy,
  terms,
  target,
  onDispatch,
  onChanged,
  onClose
}: {
  bot: Bot
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  terms: ResolvedPelagoOrgTerminology
  target: PelagoOrgRpcTarget
  onDispatch: (bot: { id: string; name: string }) => void
  onChanged: () => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const org = normalizeBotOrg(bot)
  const [role, setRole] = useState<PelagoOrgRole>(org.role)
  const [title, setTitle] = useState(org.title ?? '')
  const [level, setLevel] = useState(org.level ?? '')
  const [departmentId, setDepartmentId] = useState<string | null>(org.departmentId)
  const [managerBotId, setManagerBotId] = useState<string | null>(org.managerBotId)
  const [authority, setAuthority] = useState<PelagoBotAuthority>(() => ({ ...org.authority }))
  const [saving, setSaving] = useState(false)

  const effective = resolveEffectiveManager(
    { ...bot, org: { ...bot.org, role, departmentId, managerBotId } },
    bots,
    departments
  )
  const effectiveMgrName = effective.managerBotId
    ? (bots.find((b) => b.id === effective.managerBotId)?.name ?? effective.managerBotId)
    : terms.ownerLabel

  const blocked = new Set([bot.id, ...listSubtreeBotIds(bots, bot.id, departments)])
  const managerChoices = bots.filter(
    (candidate) =>
      !blocked.has(candidate.id) &&
      validateBotOrgAssignment(
        bots,
        bot.id,
        { role, departmentId, managerBotId: candidate.id },
        departments
      ).ok
  )
  const safeManagerValue =
    managerBotId && managerChoices.some((c) => c.id === managerBotId) ? managerBotId : AUTO_VALUE
  const roleDefaults = effectiveBotAuthority({ org: { role } }, policy)

  const runOp = async (fn: () => Promise<void>) => {
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.assignFailed', 'Failed to update org.')
          )
        }
      },
      () => setSaving(false)
    )
  }

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault()
    void runOp(async () => {
      const cleanedAuth = cleanBotAuthorityOverrides(authority)
      const nextDeptId = role === 'chief' ? null : departmentId
      const nextManagerId =
        role === 'chief' || safeManagerValue === AUTO_VALUE ? null : safeManagerValue
      // Clear stale headBotId when explicitly transferring a non-chief head out of their department.
      if (role !== 'chief' && nextDeptId !== org.departmentId) {
        for (const dept of departments) {
          if (dept.headBotId === bot.id && dept.deptId !== nextDeptId) {
            await upsertPelagoDepartment(
              { deptId: dept.deptId, name: dept.name, headBotId: null },
              target
            )
          }
        }
      }
      await assignPelagoBotOrg(
        {
          botId: bot.id,
          role,
          title: title.trim() || null,
          level: level.trim() || null,
          departmentId: nextDeptId,
          managerBotId: nextManagerId,
          authority: Object.keys(cleanedAuth).length > 0 ? cleanedAuth : null,
          ...(role === 'chief' ? { demoteExistingChief: true } : {})
        },
        target
      )
      toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
      await onChanged()
    })
  }

  const handleSetChief = () =>
    runOp(async () => {
      await assignPelagoBotOrg(
        {
          botId: bot.id,
          role: 'chief',
          managerBotId: null,
          departmentId: null,
          demoteExistingChief: true
        },
        target
      )
      // Sync local form fields so a subsequent Save does not accidentally demote the new Chief.
      setRole('chief')
      setDepartmentId(null)
      setManagerBotId(null)
      toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
      await onChanged()
    })

  const handleTogglePause = () =>
    runOp(async () => {
      await updateBot(bot, { paused: !bot.paused })
      await onChanged()
    })

  return (
    <div className="scrollbar-sleek flex h-full flex-col gap-4 overflow-y-auto p-4">
      <form onSubmit={handleSave} className="flex flex-col gap-4">
        <div className="flex items-start gap-3 border-b border-border pr-6 pb-3">
          <BotAvatar bot={bot} className="size-10 shrink-0 rounded-lg text-sm" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold text-foreground">{bot.name}</h3>
              <Badge variant={org.role === 'chief' ? 'default' : 'secondary'}>
                {roleDisplayLabel(org.role, terms)}
              </Badge>
              {bot.paused ? <Badge variant="outline">{t('ztc.org.paused', 'Paused')}</Badge> : null}
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              {t('ztc.org.inspector.effectiveLine', 'Reports to: {{manager}}', {
                manager: effectiveMgrName
              })}
              {effective.source === 'explicit'
                ? ` · ${t('ztc.org.inspector.sourceExplicit', 'explicit override')}`
                : effective.source === 'department_head' ||
                    effective.source === 'parent_department_head'
                  ? ` · ${t('ztc.org.inspector.sourceDept', 'via {{unit}} line', {
                      unit: terms.departmentLabel
                    })}`
                  : effective.source === 'chief_fallback'
                    ? ` · ${t('ztc.org.inspector.sourceChief', 'default executive line')}`
                    : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            onClick={() => {
              const failMsg = t('ztc.org.inspector.openChatFailed', 'Could not open direct chat.')
              void openBotHomeTab(bot)
                .then((ok) => (ok === false ? toast.error(failMsg) : onClose()))
                .catch((err: unknown) => toast.error(err instanceof Error ? err.message : failMsg))
            }}
          >
            <MessageSquare className="size-3" />
            <span>{t('ztc.org.inspector.openChat', 'Direct Chat')}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={bot.paused}
            onClick={() => onDispatch({ id: bot.id, name: bot.name })}
          >
            <Send className="size-3" />
            <span>{t('ztc.org.dispatchAction', 'Dispatch')}</span>
          </Button>
          {org.role !== 'chief' ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={saving}
              onClick={() => void handleSetChief()}
            >
              <Crown className="size-3" />
              <span>
                {t('ztc.org.setAsChiefNamed', 'Set as {{label}}', { label: terms.chiefLabel })}
              </span>
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={saving}
            onClick={() => void handleTogglePause()}
          >
            {bot.paused ? <Play className="size-3" /> : <Pause className="size-3" />}
            <span>
              {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
            </span>
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1">
            <Label htmlFor="pelago-insp-role">{t('ztc.org.inspector.role', 'Role')}</Label>
            <Select
              value={role}
              onValueChange={(v) => setRole(v as PelagoOrgRole)}
              disabled={saving}
            >
              <SelectTrigger id="pelago-insp-role" className="w-full" size="sm" density="compact">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="chief">{terms.chiefLabel}</SelectItem>
                <SelectItem value="lead">{terms.leadLabel}</SelectItem>
                <SelectItem value="member">{terms.memberLabel}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pelago-insp-level">
              {t('ztc.org.inspector.level', 'Level (optional)')}
            </Label>
            <Input
              id="pelago-insp-level"
              density="compact"
              maxLength={16}
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              placeholder="P6 / P7 / M2"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-insp-title">
            {t('ztc.org.edit.titleLabel', 'Title (optional)')}
          </Label>
          <Input
            id="pelago-insp-title"
            density="compact"
            maxLength={48}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('ztc.org.edit.titlePlaceholder', 'e.g. Growth Lead / Content Ops')}
          />
        </div>

        {role !== 'chief' ? (
          <div className="grid grid-cols-1 gap-2.5">
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-insp-dept">{terms.departmentLabel}</Label>
              <Select
                value={departmentId ?? NONE_DEPT}
                onValueChange={(v) => {
                  const nextDept = v === NONE_DEPT ? null : v
                  setDepartmentId(nextDept)
                  if (
                    managerBotId &&
                    !validateBotOrgAssignment(
                      bots,
                      bot.id,
                      { role, departmentId: nextDept, managerBotId },
                      departments
                    ).ok
                  ) {
                    setManagerBotId(null)
                  }
                }}
                disabled={saving}
              >
                <SelectTrigger id="pelago-insp-dept" className="w-full" size="sm" density="compact">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_DEPT}>
                    {t('ztc.org.inspector.noDepartment', 'Unassigned')}
                  </SelectItem>
                  {departments.map((dept) => (
                    <SelectItem key={dept.deptId} value={dept.deptId}>
                      {dept.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-insp-mgr">
                {t('ztc.org.inspector.reportingOverride', 'Reporting Line')}
              </Label>
              <Select
                value={safeManagerValue}
                onValueChange={(v) => setManagerBotId(v === AUTO_VALUE ? null : v)}
                disabled={saving}
              >
                <SelectTrigger id="pelago-insp-mgr" className="w-full" size="sm" density="compact">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_VALUE}>
                    {departmentId
                      ? t('ztc.org.inspector.followDeptLine', 'Auto (follow {{unit}} {{lead}})', {
                          unit: terms.departmentLabel,
                          lead: terms.leadLabel
                        })
                      : t('ztc.org.reportsToOwnerNamed', 'Direct to {{owner}}', {
                          owner: terms.ownerLabel
                        })}
                  </SelectItem>
                  {managerChoices.map((mgr) => (
                    <SelectItem key={mgr.id} value={mgr.id}>
                      {t('ztc.org.reportsToBot', '→ {{name}}', { name: mgr.name })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        ) : null}

        <PelagoOrgBotAuthorityList
          authority={authority}
          roleDefaults={roleDefaults}
          disabled={saving}
          onChange={(key, value) => setAuthority((prev) => ({ ...prev, [key]: value }))}
        />

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
            <span>{t('ztc.org.edit.save', 'Save')}</span>
          </Button>
        </div>
      </form>
      <PelagoModelPolicyOverrideSection
        scope="bot"
        botId={bot.id}
        initialPolicy={bot.modelPolicy}
        target={target}
        disabled={saving}
        onSaved={() => onChanged()}
      />
    </div>
  )
}
