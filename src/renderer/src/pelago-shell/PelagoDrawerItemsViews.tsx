// Drawer-hosted BotItemPane (Y31) and Group Items panel (Y27) for Pelago Company Desk context drawers.
import { useEffect, useRef } from 'react'
import { BotGroupItemsPanel } from '@/components/bots/BotGroupItemsPanel'
import { BotItemPane } from '@/components/bots/items/BotItemPane'
import { useBotItems } from '@/components/bots/items/use-bot-items'
import { useBotItemsShownList } from '@/components/bots/items/use-bot-items-shown-list'
import { useBotItemWalk } from '@/components/bots/items/use-bot-item-walk'
import { botRefKey } from '@/lib/bot-hosts'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { BOT_ITEM_NO_FILTER } from '../../../shared/bots/bot-item-groups'

/** Employee context drawer page hosting BotItemPane when opened from chat item chips or links. */
export function PelagoEmployeeItemDetailView({
  bot,
  uid,
  offline,
  onBack
}: {
  bot: Bot
  uid: string
  offline: boolean
  onBack: () => void
}): React.JSX.Element {
  const items = useBotItems(bot)
  const read = items.read
  const clock = useNow(60_000)
  const list = useBotItemsShownList(bot, read, BOT_ITEM_NO_FILTER, clock, '')
  const walk = useBotItemWalk(list, `pelago-drawer:${botRefKey(bot)}`)
  const openInWalk = useLatestHandler((nextUid: string) => walk.open(nextUid))
  const closeWalk = useLatestHandler(() => walk.close())
  const lastOpenedUidRef = useRef<string | null>(null)

  useEffect(() => {
    if (lastOpenedUidRef.current !== uid) {
      lastOpenedUidRef.current = uid
      openInWalk(uid)
    }
  }, [openInWalk, uid])

  const activeUid = walk.uid ?? uid

  return (
    <div data-pelago-employee-item-view="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <BotItemPane
        bot={bot}
        uid={activeUid}
        listed={read?.items.find((item) => item.uid === activeUid)}
        walk={walk}
        offline={offline}
        onBack={() => {
          closeWalk()
          onBack()
        }}
      />
    </div>
  )
}

/** Group context drawer Items tab hosting BotGroupItemsPanel (member items list + BotItemPane). */
export function PelagoDepartmentItemsTab({ group }: { group: BotGroup }): React.JSX.Element {
  return (
    <div data-pelago-department-items-view="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <BotGroupItemsPanel key={group.id} group={group} />
    </div>
  )
}
