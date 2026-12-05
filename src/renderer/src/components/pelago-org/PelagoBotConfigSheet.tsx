// Roomy slide-over Bot Settings drawer (dedicated 'sheet' host with leave-guard & Escape protection) and bot/group dialogs.
import React, { useEffect, useRef } from 'react'
import {
  LazyBotGroupMembersDialog,
  LazyImportBotDialog,
  LazyNewBotDialog
} from '@/components/bots/lazy-bot-dialogs'
import {
  BotSettingsView,
  type BotSettingsSheetControl
} from '@/components/bots/settings-view/BotSettingsView'
import { setBotSettingsPlace } from '@/components/bots/settings-view/bot-settings-place'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export function PelagoBotConfigSheet({
  hostId,
  configBot,
  onCloseConfig,
  newBotOpen,
  onNewBotOpenChange,
  importOpen,
  onImportOpenChange,
  editingGroup,
  onCloseGroupDialog
}: {
  hostId: ExecutionHostId
  configBot: Bot | null
  onCloseConfig: () => void
  newBotOpen: boolean
  onNewBotOpenChange: (open: boolean) => void
  importOpen: boolean
  onImportOpenChange: (open: boolean) => void
  editingGroup: BotGroup | 'new' | null
  onCloseGroupDialog: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const sheetControlRef = useRef<BotSettingsSheetControl | null>(null)

  useEffect(() => {
    return () => {
      setBotSettingsPlace('sheet', null)
    }
  }, [])

  const closeConfigImmediate = () => {
    setBotSettingsPlace('sheet', null)
    onCloseConfig()
  }

  const requestCloseWithGuard = () => {
    const control = sheetControlRef.current
    if (!control) {
      closeConfigImmediate()
      return
    }
    void control.askLeave().then((allowed) => {
      if (allowed) {
        closeConfigImmediate()
      }
    })
  }

  return (
    <>
      <Sheet
        open={configBot !== null}
        onOpenChange={(open) => {
          if (!open) {
            requestCloseWithGuard()
          }
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            if (sheetControlRef.current) {
              void sheetControlRef.current.handleEscape()
            } else {
              closeConfigImmediate()
            }
          }}
          onPointerDownOutside={(event) => {
            event.preventDefault()
            requestCloseWithGuard()
          }}
        >
          <SheetTitle className="sr-only">
            {configBot
              ? t('ztc.team.sidebar.configureBotNamed', 'Configure {{name}}', {
                  name: configBot.name
                })
              : t('ztc.team.sidebar.configureBot', 'Configure bot')}
          </SheetTitle>
          {configBot ? (
            <BotSettingsView
              bot={configBot}
              host="sheet"
              sheetControlRef={sheetControlRef}
              onExit={closeConfigImmediate}
              onDeleted={closeConfigImmediate}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      {newBotOpen ? (
        <React.Suspense fallback={null}>
          <LazyNewBotDialog
            open={newBotOpen}
            onOpenChange={onNewBotOpenChange}
            offerHostId={hostId}
            onCreated={() => onNewBotOpenChange(false)}
            onImport={() => onImportOpenChange(true)}
          />
        </React.Suspense>
      ) : null}
      {importOpen ? (
        <React.Suspense fallback={null}>
          <LazyImportBotDialog
            open={importOpen}
            onOpenChange={onImportOpenChange}
            onCreated={() => onImportOpenChange(false)}
          />
        </React.Suspense>
      ) : null}
      {editingGroup ? (
        <React.Suspense fallback={null}>
          <LazyBotGroupMembersDialog
            group={editingGroup === 'new' ? undefined : editingGroup}
            scopeHostId={hostId}
            onClose={onCloseGroupDialog}
          />
        </React.Suspense>
      ) : null}
    </>
  )
}
