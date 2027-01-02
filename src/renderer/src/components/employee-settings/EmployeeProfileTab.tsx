// Profile: who the employee is, where they stand in the company, and which notifications they send.
import { useContext, useId } from 'react'
import { Check } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import { roleDisplayLabel } from '@/components/pelago-org/pelago-org-display'
import { useBotNotificationToggles } from '@/components/settings/bots/use-bot-notification-toggles'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { BOT_NAME_MAX_LENGTH, type Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { EffectiveManagerSource } from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import type { PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  EmployeeSettingsErrors,
  EmployeeSettingsField,
  EmployeeSettingsPart,
  EmployeeSettingsSwitch
} from './EmployeeSettingsParts'
import type { EmployeeProfileForm } from './use-employee-profile-form'
import { managerLabel, type EmployeeSettingsOrg } from './use-employee-settings-org'

const ROLES: readonly PelagoOrgRole[] = ['member', 'lead', 'chief']
const NO_DEPARTMENT = '__none__'
const AUTOMATIC_LINE = '__auto__'

function lineSourceText(
  source: EffectiveManagerSource,
  terms: ResolvedPelagoOrgTerminology,
  t: Translate
): string | null {
  switch (source) {
    case 'explicit':
      return t('ztc.org.inspector.sourceExplicit', 'explicit override')
    case 'department_head':
    case 'parent_department_head':
      return t('ztc.org.inspector.sourceDept', 'via {{unit}} line', {
        unit: terms.departmentLabel
      })
    case 'chief_fallback':
      return t('ztc.org.inspector.sourceChief', 'default executive line')
    case 'owner':
      return null
  }
}

function ReportingFields({
  org,
  form,
  disabled,
  inDepartment
}: {
  org: EmployeeSettingsOrg
  form: EmployeeProfileForm
  disabled: boolean
  /** As saved. */
  inDepartment: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { terms, departments } = org
  const { departmentId } = form.values
  // Until the company is read, its departments have no names here.
  const shownDepartment = !org.ready
    ? ''
    : (departments.find((dept) => dept.deptId === departmentId)?.deptId ?? NO_DEPARTMENT)
  const manager = org.bots.find((entry) => entry.id === form.effective.managerBotId)
  const source = lineSourceText(form.effective.source, terms, t)
  // A chosen manager is named in the list itself; the automatic line says who it leads to.
  const leadsTo = (
    <>
      {t('ztc.org.inspector.effectiveLine', 'Reports to: {{manager}}', {
        manager: manager ? managerLabel(manager, terms) : terms.ownerLabel
      })}
      {source ? ` · ${source}` : null}
    </>
  )
  return (
    <>
      <EmployeeSettingsField label={terms.departmentLabel} htmlFor={`${id}-department`}>
        <Select
          value={shownDepartment}
          onValueChange={(next) =>
            form.change({ departmentId: next === NO_DEPARTMENT ? null : next })
          }
          disabled={disabled}
        >
          <SelectTrigger id={`${id}-department`} className="w-full min-w-0">
            <SelectValue placeholder="…" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_DEPARTMENT}>
              {t('ztc.org.inspector.noDepartment', 'Unassigned')}
            </SelectItem>
            {departments.map((dept) => (
              <SelectItem key={dept.deptId} value={dept.deptId}>
                {dept.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </EmployeeSettingsField>
      {org.ready && !inDepartment && departmentId === null ? (
        <EmployeeSettingsField
          label={t('pelago.employeeSettings.departmentName', 'Department name (optional)')}
          htmlFor={`${id}-department-name`}
        >
          <Input
            id={`${id}-department-name`}
            value={form.values.department}
            maxLength={48}
            disabled={disabled}
            placeholder={t('ztc.org.edit.departmentPlaceholder', 'e.g. Engineering / Ops')}
            onChange={(event) => form.change({ department: event.target.value })}
          />
        </EmployeeSettingsField>
      ) : null}
      <EmployeeSettingsField
        label={t('ztc.org.inspector.reportingOverride', 'Reporting Line')}
        htmlFor={`${id}-manager`}
        hint={form.managerBotId ? undefined : leadsTo}
      >
        <Select
          value={org.ready ? (form.managerBotId ?? AUTOMATIC_LINE) : ''}
          onValueChange={(next) =>
            form.change({ managerBotId: next === AUTOMATIC_LINE ? null : next })
          }
          disabled={disabled}
        >
          <SelectTrigger id={`${id}-manager`} className="w-full min-w-0">
            <SelectValue placeholder="…" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTOMATIC_LINE}>
              {departmentId
                ? t('ztc.org.inspector.followDeptLine', 'Auto (follow {{unit}} {{lead}})', {
                    unit: terms.departmentLabel,
                    lead: terms.leadLabel
                  })
                : t('ztc.org.reportsToOwnerNamed', 'Direct to {{owner}}', {
                    owner: terms.ownerLabel
                  })}
            </SelectItem>
            {form.managerChoices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                <BotAvatar bot={choice} className="size-5 shrink-0 rounded-full text-3xs" />
                <span className="truncate">{managerLabel(choice, terms)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </EmployeeSettingsField>
    </>
  )
}

function NotificationsPart({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const muted = useAppStore((s) => s.notificationsMutedByWorktree?.[workspaceId] === true)
  const toggleMuted = useAppStore((s) => s.toggleWorktreeNotificationsMuted)
  const toggles = useBotNotificationToggles(bot)
  return (
    <EmployeeSettingsPart title={t('settings.bots.notifications', 'Notifications')} separated>
      <EmployeeSettingsSwitch
        label={t('settings.bots.muteNotifications', 'Mute notifications')}
        detail={t(
          'settings.bots.muteNotificationsDescription',
          'Stop sending system notifications. Unread indicators still appear.'
        )}
        checked={muted}
        onChange={() => toggleMuted(workspaceId)}
      />
      {toggles.map((toggle) => (
        <EmployeeSettingsSwitch
          key={toggle.key}
          label={toggle.label}
          checked={bot.notifications[toggle.key]}
          onChange={(on) =>
            void update({ notifications: { ...bot.notifications, [toggle.key]: on } })
          }
        />
      ))}
    </EmployeeSettingsPart>
  )
}

export function EmployeeProfileTab({
  bot,
  org,
  form,
  update
}: {
  bot: Bot
  org: EmployeeSettingsOrg
  form: EmployeeProfileForm
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const controlsOff = useContext(SettingsControlsOffContext)
  const disabled = form.saving || controlsOff
  const orgDisabled = disabled || !org.ready
  const { values } = form
  const saveOnEnter = (event: React.FormEvent): void => {
    event.preventDefault()
    if (form.dirty && !disabled) {
      void form.save()
    }
  }
  return (
    <>
      <EmployeeSettingsErrors errors={form.errors} />
      <form onSubmit={saveOnEnter}>
        <EmployeeSettingsPart
          title={t('pelago.employeeSettings.profilePart', 'Personal details')}
          className="gap-5"
        >
          <EmployeeSettingsField
            label={t('pelago.employeeSettings.name', 'Name')}
            htmlFor={`${id}-name`}
          >
            <Input
              id={`${id}-name`}
              value={values.name}
              maxLength={BOT_NAME_MAX_LENGTH}
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={values.name.trim() ? undefined : true}
              onChange={(event) => form.change({ name: event.target.value })}
            />
          </EmployeeSettingsField>
          <EmployeeSettingsField
            label={t('ztc.org.inspector.role', 'Role')}
            labelId={`${id}-role`}
          >
            <ToggleGroup
              type="single"
              variant="segmented-card"
              aria-labelledby={`${id}-role`}
              className="grid-cols-3"
              value={values.role}
              disabled={orgDisabled}
              onValueChange={(next) => {
                const role = ROLES.find((entry) => entry === next)
                if (role) {
                  form.change({ role })
                }
              }}
            >
              {ROLES.map((role) => (
                <ToggleGroupItem
                  key={role}
                  value={role}
                  className="h-8"
                  title={roleDisplayLabel(role, org.terms)}
                >
                  {values.role === role ? (
                    <Check aria-hidden className="size-3.5 text-primary" />
                  ) : null}
                  <span className="truncate">{roleDisplayLabel(role, org.terms)}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </EmployeeSettingsField>
          <EmployeeSettingsField
            label={t('ztc.org.inspector.level', 'Level (optional)')}
            htmlFor={`${id}-level`}
          >
            <Input
              id={`${id}-level`}
              value={values.level}
              maxLength={16}
              disabled={orgDisabled}
              placeholder="P6 / P7 / M2"
              onChange={(event) => form.change({ level: event.target.value })}
            />
          </EmployeeSettingsField>
          <EmployeeSettingsField
            label={t('ztc.org.edit.titleLabel', 'Title (optional)')}
            htmlFor={`${id}-title`}
          >
            <Input
              id={`${id}-title`}
              value={values.title}
              maxLength={48}
              disabled={orgDisabled}
              placeholder={t('ztc.org.edit.titlePlaceholder', 'e.g. Growth Lead / Content Ops')}
              onChange={(event) => form.change({ title: event.target.value })}
            />
          </EmployeeSettingsField>
        </EmployeeSettingsPart>
        {/* Enter in a field saves, as the footer's Save does. */}
        <button type="submit" hidden tabIndex={-1} />
      </form>
      {org.error ? (
        <p role="status" className="text-xs leading-4 text-muted-foreground">
          {org.error}
        </p>
      ) : null}
      {/* Not in the form: there each select carries a native one, which reports a choice nobody made when its options
          arrive. */}
      {values.role === 'chief' ? null : (
        <EmployeeSettingsPart
          title={t('pelago.employeeSettings.organizationPart', 'Organization')}
          separated
          className="gap-5"
        >
          <ReportingFields
            org={org}
            form={form}
            disabled={orgDisabled}
            inDepartment={normalizeBotOrg(bot).departmentId !== null}
          />
        </EmployeeSettingsPart>
      )}
      <NotificationsPart bot={bot} update={update} />
    </>
  )
}
