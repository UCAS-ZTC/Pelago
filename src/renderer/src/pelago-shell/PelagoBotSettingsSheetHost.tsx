// Shell-level BotSettingsView slide-over Sheet host so external openBotSettings(botId, place) links work from any Pelago view.
import { useEffect, useRef } from 'react'
import {
  BotSettingsView,
  type BotSettingsSheetControl
} from '@/components/bots/settings-view/BotSettingsView'
import {
  setBotSettingsPlace,
  type BotSettingsPlace as BotSettingsViewPlace
} from '@/components/bots/settings-view/bot-settings-place'
import type { BotSettingsPlace } from '@/components/bots/bot-settings-open'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import {
  closePelagoBotSettingsSheet,
  registerPelagoBotSettingsSheetHost,
  usePelagoBotSettingsSheetRequest
} from './pelago-context-drawer-events'

function toSheetViewPlace(
  botId: string,
  place: BotSettingsPlace | undefined
): BotSettingsViewPlace {
  if (place === 'memory-history') {
    return { botId, page: 'memory', memoryTab: 'history' }
  }
  return { botId, page: place ?? null }
}

export function PelagoBotSettingsSheetHost(): React.JSX.Element {
  const t = useTranslate()
  const request = usePelagoBotSettingsSheetRequest()
  const liveBots = useBots(request !== null)
  const sheetControlRef = useRef<BotSettingsSheetControl | null>(null)

  useEffect(() => registerPelagoBotSettingsSheetHost(), [])

  useEffect(() => {
    if (!request) {
      return undefined
    }
    setBotSettingsPlace('sheet', toSheetViewPlace(request.bot.id, request.place))
    return undefined
  }, [request])

  const activeBot = request
    ? (liveBots.find(
        (entry) => entry.id === request.bot.id && entry.hostId === request.bot.hostId
      ) ?? request.bot)
    : null

  const closeImmediate = (): void => {
    setBotSettingsPlace('sheet', null)
    closePelagoBotSettingsSheet()
  }

  const requestCloseWithGuard = (): void => {
    const control = sheetControlRef.current
    if (!control) {
      closeImmediate()
      return
    }
    void control.askLeave().then((allowed) => {
      if (allowed) {
        closeImmediate()
      }
    })
  }

  return (
    <Sheet
      open={activeBot !== null}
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
          if (
            event.target instanceof Element &&
            event.target.closest('[data-inline-escape-scope]') !== null
          ) {
            return
          }
          if (sheetControlRef.current) {
            void sheetControlRef.current.handleEscape(event.target)
          } else {
            closeImmediate()
          }
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault()
          requestCloseWithGuard()
        }}
      >
        <SheetTitle className="sr-only">
          {activeBot
            ? t('ztc.team.sidebar.configureBotNamed', 'Configure {{name}}', {
                name: activeBot.name
              })
            : t('ztc.team.sidebar.configureBot', 'Configure bot')}
        </SheetTitle>
        {activeBot ? (
          <BotSettingsView
            key={`${activeBot.hostId}:${activeBot.id}`}
            bot={activeBot}
            host="sheet"
            sheetControlRef={sheetControlRef}
            onExit={closeImmediate}
            onDeleted={closeImmediate}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
