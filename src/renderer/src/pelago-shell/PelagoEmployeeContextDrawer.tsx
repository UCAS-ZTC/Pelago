// Collapsible 4-tab right-hand dossier drawer (Overview | Chats | Memory | Workspace) for an AI employee's desk.
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { BotChatsSkeleton } from '@/components/bots/BotChatsSkeleton'
import { useBotItemOpenRequest } from '@/components/bots/items/bot-item-open'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import {
  deduplicatedBotMeta,
  usePelagoOrgTerminology
} from '@/components/pelago-org/pelago-org-display'
import { setSharedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import { resolveEffectiveManager } from '../../../shared/ztc-bots/pelago-department-manager-resolution'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { listDirectReports, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { PelagoEmployeeItemDetailView } from './PelagoDrawerItemsViews'
import { PelagoEmployeeOverviewTab } from './PelagoEmployeeOverviewTab'
import { PelagoEmployeeMemoryTab, PelagoEmployeeWorkspaceTab } from './PelagoEmployeeSecondaryTabs'
import {
  clearPelagoDrawerChatsRequest,
  subscribePelagoContextDrawerOpen,
  usePelagoDrawerChatsRequested
} from './pelago-context-drawer-events'

const BotChatsTab = lazy(() =>
  import('@/components/bots/BotChatsPanel').then((module) => ({ default: module.BotChatsTab }))
)

type DrawerTabId = 'overview' | 'chats' | 'memory' | 'workspace'

const TAB_ORDER: readonly DrawerTabId[] = ['overview', 'chats', 'memory', 'workspace']

export function PelagoEmployeeContextDrawer({
  bot,
  sameHostBots,
  departments,
  hostLabel,
  worktreeId,
  target,
  onClose,
  onAfterNavigate
}: {
  bot: Bot
  sameHostBots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  hostLabel: string | null
  worktreeId: string | null
  target: PelagoOrgRpcTarget
  onClose: () => void
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const baseId = useId()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [activeTab, setActiveTab] = useState<DrawerTabId>('overview')
  const [openItemUid, setOpenItemUid] = useState<string | null>(null)
  const offline = useBotHostOffline(bot.hostId)
  const terms = usePelagoOrgTerminology(undefined, bot.hostId)
  const org = normalizeBotOrg(bot)

  const handleOpenItem = useCallback((uid: string) => {
    setOpenItemUid(uid)
  }, [])
  useBotItemOpenRequest(bot, handleOpenItem)

  useEffect(
    () =>
      subscribePelagoContextDrawerOpen((intent) => {
        if (intent.tab === 'overview') {
          setOpenItemUid(null)
          setActiveTab('overview')
        }
      }),
    []
  )

  const chatsRequested = usePelagoDrawerChatsRequested(bot.id)
  useEffect(() => {
    if (chatsRequested) {
      setOpenItemUid(null)
      setActiveTab('chats')
      clearPelagoDrawerChatsRequest()
    }
  }, [chatsRequested])

  const departmentName = useMemo(() => {
    if (org.department) {
      return org.department
    }
    if (!org.departmentId) {
      return null
    }
    return departments.find((entry) => entry.deptId === org.departmentId)?.name ?? null
  }, [departments, org.department, org.departmentId])

  const meta = deduplicatedBotMeta(bot, terms, { departmentName })

  const managerBot = useMemo(() => {
    const resolved =
      departments.length > 0
        ? resolveEffectiveManager(bot, sameHostBots, departments).managerBotId
        : org.managerBotId
    if (!resolved || resolved === bot.id) {
      return null
    }
    return sameHostBots.find((entry) => entry.id === resolved) ?? null
  }, [bot, departments, org.managerBotId, sameHostBots])

  const directReports = useMemo(
    () => listDirectReports(sameHostBots, bot.id, departments.length > 0 ? departments : undefined),
    [bot.id, departments, sameHostBots]
  )

  const jumpTo = (fn: (s: ReturnType<typeof useAppStore.getState>) => void) => {
    navigateFromRail(() => {
      setSharedPelagoHostId(bot.hostId)
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      fn(useAppStore.getState())
      onAfterNavigate?.()
    })
  }

  const tabs: { id: DrawerTabId; label: string }[] = [
    { id: 'overview', label: t('pelago.desk.tabOverview', 'Profile') },
    { id: 'chats', label: t('pelago.desk.tabChats', 'Chats') },
    { id: 'memory', label: t('pelago.desk.tabMemory', 'Memory') },
    { id: 'workspace', label: t('pelago.desk.tabWorkspace', 'Files') }
  ]

  const onTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return
    }
    event.preventDefault()
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? TAB_ORDER.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + TAB_ORDER.length) % TAB_ORDER.length
    setActiveTab(TAB_ORDER[nextIndex])
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <aside
      data-pelago-employee-drawer=""
      aria-label={t('pelago.desk.drawerAria', 'Employee context')}
      className="flex h-full w-[clamp(18rem,22vw,24rem)] shrink-0 flex-col border-l border-border bg-card text-card-foreground"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div
          role="tablist"
          aria-label={t('pelago.desk.drawerTitle', 'Employee Desk')}
          className="grid min-w-0 flex-1 grid-cols-4 gap-0.5 rounded-lg bg-muted/60 p-0.5"
        >
          {tabs.map((tab, index) => {
            const selected = activeTab === tab.id
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el
                }}
                id={`${baseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={selected ? `${baseId}-panel` : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => {
                  setOpenItemUid(null)
                  setActiveTab(tab.id)
                }}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                className={cn(
                  'truncate rounded-md px-2 py-1 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected
                    ? 'bg-card text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t('pelago.desk.closeDrawer', 'Close employee context')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>

      {openItemUid ? (
        <PelagoEmployeeItemDetailView
          bot={bot}
          uid={openItemUid}
          offline={offline}
          onBack={() => setOpenItemUid(null)}
        />
      ) : activeTab === 'chats' ? (
        <div
          id={`${baseId}-panel`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-chats`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Suspense fallback={<BotChatsSkeleton toolbar />}>
            <BotChatsTab key={bot.id} bot={bot} />
          </Suspense>
        </div>
      ) : (
        <div
          id={`${baseId}-panel`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${activeTab}`}
          tabIndex={0}
          className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {activeTab === 'overview' ? (
            <PelagoEmployeeOverviewTab
              bot={bot}
              meta={meta}
              departmentName={departmentName}
              managerBot={managerBot}
              directReports={directReports}
              target={target}
              offline={offline}
              onJump={jumpTo}
              onAfterNavigate={onAfterNavigate}
            />
          ) : activeTab === 'memory' ? (
            <PelagoEmployeeMemoryTab bot={bot} departmentName={departmentName} onJump={jumpTo} />
          ) : (
            <PelagoEmployeeWorkspaceTab
              bot={bot}
              target={target}
              hostLabel={hostLabel}
              worktreeId={worktreeId}
              offline={offline}
              onJump={jumpTo}
              onAfterNavigate={onAfterNavigate}
            />
          )}
        </div>
      )}
    </aside>
  )
}
