// An employee's matter on Home: the question in full with its answers, the same view as in the employee's panel.
import { useRef } from 'react'
import { ActivityInboxBotItemPopoverPane } from '@/components/activity/inbox/ActivityInboxBotItemPopover'
import { openBotHomePanelFromSidebar } from '@/components/bots/BotRow'
import { canBotItemPaneTakeFocus } from '@/components/bots/items/bot-item-comment-typing'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { BotItemView } from '@/components/bots/items/BotItemView'
import type { BotItemCommentBoxHandle } from '@/components/bots/items/use-bot-item-comment-box-handle'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export function PelagoBriefingBotItemDialog({
  entry,
  settled,
  onClose
}: {
  entry: Extract<PelagoNeedsYouItem, { kind: 'bot-item' }>
  /** It stopped waiting for the owner while, or before, it was opened. */
  settled: boolean
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { bot, item } = entry
  const paneRef = useRef<HTMLDivElement | null>(null)
  const commentRef = useRef<BotItemCommentBoxHandle | null>(null)
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        surface="opaque-panel"
        showCloseButton={false}
        data-pelago-briefing-bot-item-dialog={item.uid}
        className="flex h-[min(720px,calc(100dvh-3rem))] flex-col overflow-hidden sm:max-w-xl [--bot-item-gutter:20px] [--bot-item-surface:var(--popover)]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          paneRef.current?.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={(event) => {
          if (commentRef.current?.holdsEscape(event.target)) {
            event.preventDefault()
          }
        }}
      >
        <DialogTitle className="sr-only">{item.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('pelago.briefing.decisions.botItemDialogDesc', 'Read what {{name}} asks and answer here.', {
            name: bot.name
          })}
        </DialogDescription>
        <ActivityInboxBotItemPopoverPane
          bot={bot}
          paneRef={paneRef}
          commentRef={commentRef}
          canOpenInBot
          onClose={onClose}
          onOpenInBot={() => {
            onClose()
            openBotHomePanelFromSidebar(bot, () => openBotItem(bot, item.uid))
          }}
        >
          {(comment) => (
            <>
              {settled ? (
                <p
                  role="status"
                  data-pelago-briefing-bot-item-settled=""
                  className="shrink-0 px-5 pt-2 text-xs text-muted-foreground"
                >
                  {t(
                    'pelago.briefing.decisions.noLongerWaiting',
                    'This is settled; nothing waits for you here.'
                  )}
                </p>
              ) : null}
              <BotItemView
                key={item.uid}
                bot={bot}
                uid={item.uid}
                listed={item}
                takeFocus={canBotItemPaneTakeFocus}
                commentRef={comment}
              />
            </>
          )}
        </ActivityInboxBotItemPopoverPane>
      </DialogContent>
    </Dialog>
  )
}
