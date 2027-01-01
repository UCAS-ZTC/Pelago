// Identity header, quick-action bar, and delete-confirm footer inside PelagoOrgBotInspector.
import { Crown, Loader2, MessageSquare, Pause, Pencil, Play, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { BotNameInlineEdit } from '@/components/bots/BotNameInlineEdit'
import { BotPictureButton } from '@/components/bots/BotPictureButton'
import { useBotPictureSetting } from '@/components/settings/bots/use-bot-picture-setting'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { deleteBot, openBotHomeTab } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import type { resolveEffectiveManager } from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { roleDisplayLabel } from './pelago-org-display'

export async function removePelagoEmployee(bot: Bot): Promise<boolean> {
  const home = selectFolderWorkspaceOnHost(
    useAppStore.getState(),
    bot.folderWorkspaceId,
    bot.hostId
  )
  if (!home) {
    await deleteBot(bot)
    return true
  }
  const { activeView, activeWorktreeId } = useAppStore.getState()
  const wasOnTheirPage = activeView === 'terminal' && activeWorktreeId === folderWorkspaceKey(home.id)
  let removeError: unknown
  const deleted = await deleteFolderWorkspaceUnlessUnsaved(
    useAppStore.getState,
    home.id,
    bot.hostId,
    {
      remove: () =>
        deleteBot(bot).then(
          () => true,
          (error: unknown) => {
            removeError = error
            throw error
          }
        )
    }
  )
  if (deleted === false && removeError) {
    throw removeError
  }
  // Their page is gone, and what stands behind it is the empty page of the engineering side.
  if (deleted === true && wasOnTheirPage) {
    useAppStore.getState().openZtcDashboardPage()
  }
  return deleted === true
}

export function PelagoOrgBotInspectorHeader({
  bot,
  role,
  terms,
  effective,
  effectiveMgrName,
  saving,
  hostOffline = false,
  onUpdateBot,
  onDispatch,
  onSetChief,
  onTogglePause,
  onClose
}: {
  bot: Bot
  role: PelagoOrgRole
  terms: ResolvedPelagoOrgTerminology
  effective: ReturnType<typeof resolveEffectiveManager>
  effectiveMgrName: string
  saving: boolean
  hostOffline?: boolean
  onUpdateBot: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  onDispatch: (target: { id: string; name: string }) => void
  onSetChief: () => void
  onTogglePause: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const picture = useBotPictureSetting(bot, onUpdateBot)
  const controlsDisabled = saving || hostOffline
  const sourceSuffix =
    effective.source === 'explicit'
      ? ` · ${t('ztc.org.inspector.sourceExplicit', 'explicit override')}`
      : effective.source === 'department_head' || effective.source === 'parent_department_head'
        ? ` · ${t('ztc.org.inspector.sourceDept', 'via {{unit}} line', {
            unit: terms.departmentLabel
          })}`
        : effective.source === 'chief_fallback'
          ? ` · ${t('ztc.org.inspector.sourceChief', 'default executive line')}`
          : ''

  return (
    <>
      <div className="flex items-start gap-3 border-b border-border pr-10 pb-3">
        <fieldset disabled={controlsDisabled} className="contents">
          <BotPictureButton
            bot={bot}
            picture={picture}
            avatarClassName="size-10 shrink-0 rounded-lg text-sm"
            className="rounded-lg"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-2xs"
            >
              <Pencil className="size-2.5" />
            </span>
          </BotPictureButton>
        </fieldset>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <fieldset disabled={controlsDisabled} className="contents">
              <BotNameInlineEdit
                bot={bot}
                update={onUpdateBot}
                className="text-sm font-semibold leading-5 text-foreground"
              />
            </fieldset>
            <Badge variant={role === 'chief' ? 'default' : 'secondary'}>
              {roleDisplayLabel(role, terms)}
            </Badge>
            {bot.paused ? <Badge variant="outline">{t('ztc.org.paused', 'Paused')}</Badge> : null}
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {t('ztc.org.inspector.effectiveLine', 'Reports to: {{manager}}', {
              manager: effectiveMgrName
            })}
            {sourceSuffix}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={saving}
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
          disabled={bot.paused || saving}
          onClick={() => onDispatch({ id: bot.id, name: bot.name })}
        >
          <Send className="size-3" />
          <span>{t('ztc.org.dispatchAction', 'Assign a task')}</span>
        </Button>
        {role !== 'chief' ? (
          <Button type="button" size="xs" variant="outline" disabled={saving} onClick={onSetChief}>
            <Crown className="size-3" />
            <span>
              {t('ztc.org.setAsChiefNamed', 'Set as {{label}}', { label: terms.chiefLabel })}
            </span>
          </Button>
        ) : null}
        <Button type="button" size="xs" variant="ghost" disabled={saving} onClick={onTogglePause}>
          {bot.paused ? <Play className="size-3" /> : <Pause className="size-3" />}
          <span>
            {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
          </span>
        </Button>
      </div>
    </>
  )
}

export function PelagoOrgBotInspectorFooter({
  confirmDelete,
  saving,
  hostOffline,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
  onClose
}: {
  confirmDelete: boolean
  saving: boolean
  hostOffline: boolean
  onStartDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-dialog-surface px-4 py-2.5">
      {confirmDelete ? (
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="destructive"
            disabled={saving || hostOffline}
            onClick={onConfirmDelete}
          >
            {t('pelago.org.inspector.confirmDeleteBtn', 'Confirm Delete')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={saving}
            onClick={onCancelDelete}
          >
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          size="xs"
          variant="ghost-destructive"
          disabled={saving || hostOffline}
          onClick={onStartDelete}
        >
          <Trash2 className="size-3" aria-hidden />
          <span>{t('pelago.org.inspector.deleteBtn', 'Delete Employee')}</span>
        </Button>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
          {t('ztc.cards.cancel', 'Cancel')}
        </Button>
        <Button type="submit" form="pelago-bot-inspector-form" size="sm" disabled={saving}>
          {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
          <span>{t('ztc.org.edit.save', 'Save')}</span>
        </Button>
      </div>
    </div>
  )
}

export function PelagoOrgBotReportingFields({
  terms,
  departmentId,
  departments,
  safeManagerValue,
  managerChoices,
  saving,
  noneDeptValue,
  autoValue,
  onDepartmentChange,
  onManagerChange
}: {
  terms: ResolvedPelagoOrgTerminology
  departmentId: string | null
  departments: readonly PelagoDepartmentRecord[]
  safeManagerValue: string
  managerChoices: readonly Bot[]
  saving: boolean
  noneDeptValue: string
  autoValue: string
  onDepartmentChange: (nextDept: string | null) => void
  onManagerChange: (nextManager: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-1 gap-2.5">
      <div className="flex flex-col gap-1">
        <Label htmlFor="pelago-insp-dept">{terms.departmentLabel}</Label>
        <Select
          value={departmentId ?? noneDeptValue}
          onValueChange={(v) => onDepartmentChange(v === noneDeptValue ? null : v)}
          disabled={saving}
        >
          <SelectTrigger id="pelago-insp-dept" className="w-full" size="xs" density="compact">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={noneDeptValue}>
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
          onValueChange={(v) => onManagerChange(v === autoValue ? null : v)}
          disabled={saving}
        >
          <SelectTrigger id="pelago-insp-mgr" className="w-full" size="xs" density="compact">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={autoValue}>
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
  )
}
