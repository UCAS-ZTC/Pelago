// Pelago's reminder that a colleague's report still waits for a check: one quiet line, never the colleague's words.
import { BellRing } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  readDelegationReviewReminder,
  type DelegationReviewReminder
} from '../../../../../../shared/ztc-bots/pelago-delegation-notice-text'
import { NativeChatEventRow } from '../events/NativeChatEventRow'

export function nativeChatReviewReminder(message: NativeChatMessage): DelegationReviewReminder | null {
  if (message.from?.workNotice?.origin !== 'delegation') {
    return null
  }
  return readDelegationReviewReminder(
    message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
  )
}

export function NativeChatReviewReminderRow({
  reminder: { name, title, passedUp, report },
  timestamp,
  messageId
}: {
  reminder: DelegationReviewReminder
  timestamp: number | null
  messageId: string
}): React.JSX.Element {
  const t = useTranslate()
  const line = passedUp
    ? t(
        'pelago.workNotice.reviewPassedUp',
        'Nobody has checked “{{title}}” from {{name}} yet, so it came here',
        { name, title }
      )
    : t('pelago.workNotice.reviewReminder', 'Reminder: “{{title}}” from {{name}} still waits for a check', {
        name,
        title
      })
  return (
    <NativeChatEventRow
      icon={<BellRing aria-hidden className="size-3.5" />}
      timestamp={timestamp}
      label={line}
      details={report ? <p className="whitespace-pre-wrap">{report}</p> : undefined}
      disclosureKey={`review-reminder:${messageId}`}
    >
      {line}
    </NativeChatEventRow>
  )
}
