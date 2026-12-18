// Slide-over Employee Inspector Sheet, quick actions, and Employees roster section for PelagoCompanySidebar.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { hasCustomTitleBar } from '@/app-shell/chrome/app-window-chrome'
import { botErrorMessage, botFolderDisplay } from '@/components/bots/bot-presentation'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { PelagoDispatchDialog } from '@/components/pelago-org/PelagoDispatchDialog'
import { PelagoOrgBotInspector } from '@/components/pelago-org/PelagoOrgBotInspector'
import { removePelagoEmployee } from '@/components/pelago-org/PelagoOrgBotInspectorHeader'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBotHost, updateBot } from '@/lib/bot-catalog'
import { botHostTarget, botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import type { Bot } from '../../../shared/bot-types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import {
  PelagoSidebarBotRow,
  PelagoSidebarRosterGroupHeader,
  type PelagoRosterGroup
} from './PelagoSidebarRosterRows'

export function usePelagoSidebarEmployeeActions(): {
  togglePause: (bot: Bot) => Promise<void>
  deleteEmployee: (bot: Bot) => Promise<void>
} {
  const t = useTranslate()
  const confirm = useConfirmationDialog()

  const togglePause = async (bot: Bot): Promise<void> => {
    try {
      await updateBot(bot, { paused: !bot.paused })
      await refreshBotHost(bot.hostId)
    } catch (error) {
      toast.error(botErrorMessage(error))
    }
  }

  const deleteEmployee = async (bot: Bot): Promise<void> => {
    const home = selectFolderWorkspaceOnHost(
      useAppStore.getState(),
      bot.folderWorkspaceId,
      bot.hostId
    )
    const confirmed = await confirm({
      title: t('bots.row.deleteTitle', 'Delete {{name}}?', { name: bot.name }),
      description: t(
        'bots.row.deleteDescription',
        'Its folder stays at {{path}}, with its soul and memory.',
        { path: home?.folderPath ?? botFolderDisplay(bot.folder) }
      ),
      confirmLabel: t('pelago.org.inspector.confirmDeleteBtn', 'Confirm Delete'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return
    }
    try {
      const deleted = await removePelagoEmployee(bot)
      if (deleted) {
        toast.success(t('pelago.org.inspector.deleted', 'Employee removed.'))
      }
    } catch (error) {
      toast.error(botErrorMessage(error))
    }
  }

  return { togglePause, deleteEmployee }
}

export function PelagoSidebarEmployeeInspectorSheet({
  hostId,
  bot,
  bots,
  departments,
  terms,
  onClose
}: {
  hostId: ExecutionHostId
  bot: Bot | null
  bots: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const target = botHostTarget(hostId)
  const [dispatchBot, setDispatchBot] = useState<{ id: string; name: string } | null>(null)
  const org = usePelagoOrgState({ hostId, target, enabled: bot !== null })
  const effectiveDepartments = org.state?.departments ?? departments ?? []
  const policy = org.state?.governancePolicy ?? 'balanced'

  const handleChanged = async (): Promise<void> => {
    await Promise.all([refreshBotHost(hostId).catch(() => undefined), org.refresh()])
  }

  return (
    <>
      <Sheet open={bot !== null} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side="right"
          className={cn(hasCustomTitleBar && 'pt-9 [&>[data-slot=sheet-close]]:top-11')}
        >
          <SheetTitle className="sr-only">
            {bot?.name ?? t('ztc.org.inspector.fallbackTitle', 'Inspector')}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t('ztc.org.inspector.srDesc', 'Organization inspector panel')}
          </SheetDescription>
          {bot ? (
            <PelagoOrgBotInspector
              key={`${hostId}:${bot.id}`}
              bot={bot}
              bots={bots}
              departments={effectiveDepartments}
              policy={policy}
              terms={terms}
              target={target}
              onDispatch={setDispatchBot}
              onChanged={handleChanged}
              onClose={onClose}
            />
          ) : null}
        </SheetContent>
      </Sheet>
      <PelagoDispatchDialog
        key={dispatchBot?.id ?? 'closed'}
        bot={dispatchBot}
        target={target}
        onClose={() => setDispatchBot(null)}
        onDispatched={handleChanged}
      />
    </>
  )
}

export function PelagoSidebarEmployeesSection({
  hostId,
  bots,
  rosterGroups,
  departments,
  terms,
  activeView,
  activeBotId,
  needsYouByBotId,
  unreadByBotKey,
  onOpenBot,
  onHireClick,
  onAfterNavigate
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  rosterGroups: readonly PelagoRosterGroup[]
  departments?: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  activeView: string
  activeBotId: string | null
  needsYouByBotId: ReadonlyMap<string, number>
  unreadByBotKey: ReadonlyMap<string, boolean>
  onOpenBot: (bot: Bot) => void
  onHireClick: () => void
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [inspectedBotId, setInspectedBotId] = useState<string | null>(null)
  const employeeActions = usePelagoSidebarEmployeeActions()
  const inspectedBot = inspectedBotId ? (bots.find((b) => b.id === inspectedBotId) ?? null) : null

  return (
    <>
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-2">
          <span className="text-3xs font-semibold uppercase tracking-wider text-sidebar-foreground/75">
            {t('pelago.sidebar.employees', 'Employees')}
            {bots.length > 0 ? ` · ${bots.length}` : ''}
          </span>
          <button
            type="button"
            aria-label={t('pelago.sidebar.hireEmployee', 'Hire employee')}
            onClick={onHireClick}
            className="rounded p-0.5 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        </div>

        {bots.length === 0 ? (
          <button
            type="button"
            data-pelago-hire-first=""
            onClick={onHireClick}
            className="mx-0.5 flex items-center gap-2 rounded-xl border border-dashed border-sidebar-border px-2.5 py-2 text-left text-2xs font-medium text-sidebar-foreground/80 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Plus className="size-3.5 shrink-0" aria-hidden />
            <span>{t('pelago.sidebar.hireFirst', 'Hire first employee')}</span>
          </button>
        ) : null}

        {rosterGroups.map((group) => {
          const depth = Math.min(group.depth ?? 0, 4)
          return (
            <div
              key={group.id}
              style={depth > 0 ? { marginLeft: depth * 10 } : undefined}
              className={cn(
                'flex flex-col gap-0.5',
                depth > 0 && 'border-l border-sidebar-border/70 pl-1.5'
              )}
            >
              {group.label ? (
                <PelagoSidebarRosterGroupHeader
                  groupId={group.id}
                  label={group.label}
                  isEmpty={group.bots.length === 0}
                  onAddEmployee={(deptId, deptName) => {
                    openBotTemplates(undefined, {
                      departmentId: deptId,
                      departmentName: deptName,
                      hostId
                    })
                    onAfterNavigate?.()
                  }}
                />
              ) : null}
              {group.bots.map((bot) => (
                <PelagoSidebarBotRow
                  key={`${bot.hostId}:${bot.id}`}
                  bot={bot}
                  terms={terms}
                  isActive={activeView === 'terminal' && activeBotId === bot.id}
                  needsYouCount={needsYouByBotId.get(bot.id) ?? 0}
                  isUnread={unreadByBotKey.get(botRefKey(bot)) === true}
                  onOpen={() => onOpenBot(bot)}
                  onInspect={() => setInspectedBotId(bot.id)}
                  onTogglePause={() => void employeeActions.togglePause(bot)}
                  onDelete={() => void employeeActions.deleteEmployee(bot)}
                />
              ))}
            </div>
          )
        })}
      </section>

      <PelagoSidebarEmployeeInspectorSheet
        hostId={hostId}
        bot={inspectedBot}
        bots={bots}
        departments={departments}
        terms={terms}
        onClose={() => setInspectedBotId(null)}
      />
    </>
  )
}
