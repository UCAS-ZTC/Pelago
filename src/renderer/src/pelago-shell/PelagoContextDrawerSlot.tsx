// Unified right-hand context drawer host switching between Employee Desk and War Room Channel dossiers.
import { useEffect, useRef } from 'react'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { PelagoDepartmentContextDrawer } from './PelagoDepartmentContextDrawer'
import { PelagoEmployeeContextDrawer } from './PelagoEmployeeContextDrawer'

export type PelagoContextDrawerSlotProps = {
  activeBot: Bot | null
  activeGroup: BotGroup | null
  activeGroupRoom: BotGroup | null
  sameHostBots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  groupMetaList: readonly PelagoGroupMetaRecord[]
  hostLabel: string | null
  worktreeId: string | null
  botTarget: PelagoOrgRpcTarget
  narrow?: boolean
  onClose: () => void
}

export function PelagoContextDrawerSlot({
  activeBot,
  activeGroup,
  activeGroupRoom,
  sameHostBots,
  departments,
  groupMetaList,
  hostLabel,
  worktreeId,
  botTarget,
  narrow = false,
  onClose
}: PelagoContextDrawerSlotProps): React.JSX.Element | null {
  const t = useTranslate()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const inlineDrawerRef = useRef<HTMLDivElement | null>(null)
  const onAfterNavigate = narrow ? onClose : undefined
  const hasDrawer = activeBot !== null || activeGroup !== null
  useKeepFloatingTerminalTriggerClear(inlineDrawerRef, !narrow && hasDrawer)

  useEffect(() => {
    if (!narrow) {
      return undefined
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [narrow])

  const content = activeBot ? (
    <PelagoEmployeeContextDrawer
      key={`bot:${activeBot.hostId}:${activeBot.id}`}
      bot={activeBot}
      sameHostBots={sameHostBots}
      departments={departments}
      hostLabel={hostLabel}
      worktreeId={worktreeId}
      target={botTarget}
      onClose={onClose}
      onAfterNavigate={onAfterNavigate}
    />
  ) : activeGroup ? (
    <PelagoDepartmentContextDrawer
      key={`group:${activeGroup.hostId}:${activeGroup.id}`}
      group={activeGroup}
      roomGroup={activeGroupRoom ?? activeGroup}
      sameHostBots={sameHostBots}
      departments={departments}
      groupMetaList={groupMetaList}
      hostLabel={hostLabel}
      worktreeId={worktreeId}
      onClose={onClose}
      onAfterNavigate={onAfterNavigate}
    />
  ) : null

  if (!content) {
    return null
  }

  if (!narrow) {
    return (
      <div ref={inlineDrawerRef} className="flex h-full shrink-0">
        {content}
      </div>
    )
  }

  const aria = activeBot
    ? t('pelago.desk.drawerAria', 'Employee context')
    : t('pelago.warroom.drawerAria', 'Channel context')
  const closeAria = activeBot
    ? t('pelago.desk.closeDrawer', 'Close employee context')
    : t('pelago.warroom.closeDrawer', 'Close channel context')

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-pelago-narrow-drawer=""
      role="dialog"
      aria-modal="true"
      aria-label={aria}
      className="fixed inset-0 z-40 flex justify-end outline-none"
    >
      <button
        type="button"
        data-pelago-nodrag=""
        aria-label={closeAria}
        onClick={onClose}
        className="fixed inset-0 bg-foreground/20 backdrop-blur-[1px]"
      />
      <div className="relative z-10 flex h-full max-w-[85vw] shadow-lg">{content}</div>
    </div>
  )
}
