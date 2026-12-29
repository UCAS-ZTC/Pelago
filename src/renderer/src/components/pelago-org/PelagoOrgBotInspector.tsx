// Right-side Sheet Inspector for a selected Bot inside the Company Pyramid Org Chart.
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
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
import { useConfirmBotAgentSwitch } from '@/components/bots/bot-home-chat-confirm'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useBotAgentMenu } from '@/components/bots/use-bot-agent-choices'
import { openBotChat, updateBot } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { isBotToolsOffAgent } from '../../../../shared/bots/pelago-bot-agent-capabilities'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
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
import { PelagoBotModelFabricPicker } from '@/components/bots/PelagoBotModelFabricPicker'
import { useAppStore } from '@/store'
import { PelagoEmployeeStandingLink } from './PelagoEmployeeStandingLink'
import { requestPelagoOrgStandingNavigation } from './pelago-org-rail-navigation'
import {
  PelagoOrgBotInspectorFooter,
  PelagoOrgBotInspectorHeader,
  PelagoOrgBotReportingFields,
  removePelagoEmployee
} from './PelagoOrgBotInspectorHeader'
import { PelagoModelPolicyOverrideSection } from './PelagoModelPolicyOverrideSection'
import {
  buildBotInspectorBaseline,
  isBotInspectorDirty,
  PelagoUnsavedDiscardBanner,
  usePelagoSheetUnsavedGuard
} from './PelagoUnsavedDiscardGuard'
import {
  assignPelagoBotOrg,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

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
  const menu = useBotAgentMenu(bot.hostId, true, bot.agent)
  const hostOffline = useBotHostOffline(bot.hostId)
  const confirmAgentSwitch = useConfirmBotAgentSwitch()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const org = normalizeBotOrg(bot)
  const [baseline, setBaseline] = useState(() => buildBotInspectorBaseline(org))
  const [role, setRole] = useState<PelagoOrgRole>(org.role)
  const [title, setTitle] = useState(org.title ?? '')
  const [level, setLevel] = useState(org.level ?? '')
  const [departmentId, setDepartmentId] = useState<string | null>(org.departmentId)
  const [managerBotId, setManagerBotId] = useState<string | null>(org.managerBotId)
  const [authority, setAuthority] = useState<PelagoBotAuthority>(() => ({ ...org.authority }))
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const isDirty = isBotInspectorDirty(baseline, {
    role, title, level, departmentId, managerBotId, authority
  })

  const requestConfirmDiscard = useCallback(() => setConfirmDiscard(true), [])
  usePelagoSheetUnsavedGuard({
    rootRef, dirty: isDirty, disabled: saving, onRequestConfirm: requestConfirmDiscard
  })

  const handleRequestClose = () => {
    if (saving) { return }
    if (isDirty) { setConfirmDiscard(true); return }
    onClose()
  }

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
      setBaseline(
        buildBotInspectorBaseline({
          role, title, level, departmentId: nextDeptId, managerBotId: nextManagerId, authority: cleanedAuth
        })
      )
      setConfirmDiscard(false)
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
      setBaseline((prev) => ({ ...prev, role: 'chief', departmentId: null, managerBotId: null }))
      setConfirmDiscard(false)
      toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
      await onChanged()
    })

  const handleTogglePause = () =>
    runOp(async () => {
      await updateBot(bot, { paused: !bot.paused })
      await onChanged()
    })

  const handleUpdateBot = async (updates: BotUpdateParams['updates']): Promise<Bot | null> => {
    try {
      const updated = await updateBot(bot, updates)
      if (updated) {
        await onChanged()
      }
      return updated
    } catch (err) {
      toast.error(botErrorMessage(err))
      return null
    }
  }

  const handleConfirmDelete = () =>
    runOp(async () => {
      const deleted = await removePelagoEmployee(bot)
      if (!deleted) {
        setConfirmDelete(false)
        return
      }
      toast.success(t('pelago.org.inspector.deleted', 'Employee removed.'))
      onClose()
      await onChanged()
    })

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col">
      <div className="@container scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {confirmDiscard && isDirty ? (
          <PelagoUnsavedDiscardBanner
            onKeepEditing={() => setConfirmDiscard(false)}
            onDiscard={onClose}
          />
        ) : null}
        <form id="pelago-bot-inspector-form" onSubmit={handleSave} className="flex flex-col gap-4">
          <PelagoOrgBotInspectorHeader
            bot={bot}
            role={org.role}
            terms={terms}
            effective={effective}
            effectiveMgrName={effectiveMgrName}
            saving={saving}
            hostOffline={hostOffline}
            onUpdateBot={handleUpdateBot}
            onDispatch={onDispatch}
            onSetChief={() => void handleSetChief()}
            onTogglePause={() => void handleTogglePause()}
            onClose={handleRequestClose}
          />

          <div className="grid grid-cols-1 gap-2.5 @sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-insp-role">{t('ztc.org.inspector.role', 'Role')}</Label>
              <Select
                value={role}
                onValueChange={(v) => setRole(v as PelagoOrgRole)}
                disabled={saving}
              >
                <SelectTrigger id="pelago-insp-role" className="w-full" size="xs" density="compact">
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
                disabled={saving}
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
              disabled={saving}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('ztc.org.edit.titlePlaceholder', 'e.g. Growth Lead / Content Ops')}
            />
          </div>

          {role !== 'chief' ? (
            <PelagoOrgBotReportingFields
              terms={terms}
              departmentId={departmentId}
              departments={departments}
              safeManagerValue={safeManagerValue}
              managerChoices={managerChoices}
              saving={saving}
              noneDeptValue={NONE_DEPT}
              autoValue={AUTO_VALUE}
              onDepartmentChange={(nextDept) => {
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
              onManagerChange={setManagerBotId}
            />
          ) : null}

          <PelagoOrgBotAuthorityList
            authority={authority}
            roleDefaults={roleDefaults}
            disabled={saving}
            onChange={(key, value) => setAuthority((prev) => ({ ...prev, [key]: value }))}
          />
        </form>
        <PelagoEmployeeStandingLink
          botId={bot.id}
          target={target}
          offline={hostOffline}
          onOpen={() => {
            onClose()
            requestPelagoOrgStandingNavigation()
            useAppStore.getState().openZtcDashboardPage?.('org')
          }}
        />
        <PelagoBotModelFabricPicker
          hostId={bot.hostId}
          target={target}
          agent={bot.agent}
          installedAgents={menu.choices}
          value={bot.modelFabric}
          disabled={saving || hostOffline}
          compact
          onChange={({ agent: nextAgent, modelFabric }) =>
            void runOp(async () => {
              const switching = nextAgent !== bot.agent
              const needConfirm =
                switching &&
                (!isAgentSessionProviderSwitchReleased() || isBotToolsOffAgent(nextAgent))
              if (needConfirm && !(await confirmAgentSwitch(bot, nextAgent))) {
                return
              }
              const updated = await updateBot(bot, {
                ...(switching ? { agent: nextAgent } : {}),
                modelFabric
              })
              if (switching && updated) {
                await openBotChat(updated).catch(() => {})
              }
              toast.success(t('pelago.modelFabric.picker.saved', 'Employee model source updated.'))
              await onChanged()
            })
          }
        />
        <PelagoModelPolicyOverrideSection
          scope="bot"
          botId={bot.id}
          initialPolicy={bot.modelPolicy}
          target={target}
          disabled={saving}
          onSaved={() => onChanged()}
        />
      </div>
      <PelagoOrgBotInspectorFooter
        confirmDelete={confirmDelete}
        saving={saving}
        hostOffline={hostOffline}
        onStartDelete={() => setConfirmDelete(true)}
        onCancelDelete={() => setConfirmDelete(false)}
        onConfirmDelete={() => void handleConfirmDelete()}
        onClose={handleRequestClose}
      />
    </div>
  )
}
