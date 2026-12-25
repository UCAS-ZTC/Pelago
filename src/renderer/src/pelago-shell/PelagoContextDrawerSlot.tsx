// Unified right-hand context drawer host switching between Employee Desk and War Room Channel dossiers.
import { useEffect, useRef, useState } from 'react'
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
  groupMetaLoaded?: boolean
  hostLabel: string | null
  worktreeId: string | null
  botTarget: PelagoOrgRpcTarget
  narrow?: boolean
  onClose: () => void
}

function PelagoNarrowContextDrawerDialog({
  ariaLabel,
  closeAriaLabel,
  onClose,
  children
}: {
  ariaLabel: string
  closeAriaLabel: string
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const [initialActiveElement] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  )

  useEffect(() => {
    const dialog = dialogRef.current
    const previous =
      initialActiveElement &&
      initialActiveElement.isConnected &&
      !dialog?.contains(initialActiveElement)
        ? initialActiveElement
        : document.activeElement instanceof HTMLElement && !dialog?.contains(document.activeElement)
          ? document.activeElement
          : null
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true })
    }
    return () => {
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [initialActiveElement])

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-pelago-narrow-drawer=""
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      className="fixed inset-0 z-40 flex justify-end outline-none"
      style={{ paddingTop: 'var(--window-controls-height, 0px)' }}
    >
      <button
        type="button"
        data-pelago-nodrag=""
        aria-label={closeAriaLabel}
        onClick={onClose}
        className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
      />
      <div className="relative z-10 flex h-full max-w-[85vw] shadow-lg">{children}</div>
    </div>
  )
}

export function PelagoContextDrawerSlot({
  activeBot,
  activeGroup,
  activeGroupRoom,
  sameHostBots,
  departments,
  groupMetaList,
  groupMetaLoaded = true,
  hostLabel,
  worktreeId,
  botTarget,
  narrow = false,
  onClose
}: PelagoContextDrawerSlotProps): React.JSX.Element | null {
  const t = useTranslate()
  const inlineDrawerRef = useRef<HTMLDivElement | null>(null)
  const onAfterNavigate = narrow ? onClose : undefined
  const hasDrawer = activeBot !== null || activeGroup !== null
  useKeepFloatingTerminalTriggerClear(inlineDrawerRef, !narrow && hasDrawer)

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
      groupMetaLoaded={groupMetaLoaded}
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
    <PelagoNarrowContextDrawerDialog ariaLabel={aria} closeAriaLabel={closeAria} onClose={onClose}>
      {content}
    </PelagoNarrowContextDrawerDialog>
  )
}
