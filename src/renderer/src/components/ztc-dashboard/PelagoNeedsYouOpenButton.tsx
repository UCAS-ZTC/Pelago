// The one button of a row that is settled elsewhere, named after what it opens.
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

function openWords(item: PelagoNeedsYouItem, answersHere: boolean, t: Translate): string {
  switch (item.kind) {
    case 'workflow-draft':
      return t('pelago.workflows.home.read', 'Read the plan')
    case 'agent-session':
      return t('ztc.home.inbox.openSession', 'Jump to Session')
    case 'bot-item':
      return answersHere
        ? t('pelago.briefing.decisions.action.reply', 'Reply')
        : t('ztc.home.inbox.openBot', 'Open Bot')
    case 'access-request':
      return t('ztc.home.inbox.reviewAccess', 'Review Access')
    default:
      return t('ztc.home.inbox.inspect', 'Inspect')
  }
}

export function PelagoNeedsYouOpenButton({
  item,
  answersHere,
  onActivate
}: {
  item: PelagoNeedsYouItem
  answersHere: boolean
  onActivate: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button type="button" size="xs" variant="outline" onClick={onActivate}>
      {item.kind === 'bot-item' && answersHere ? null : (
        <ExternalLink className="size-3" aria-hidden />
      )}
      <span>{openWords(item, answersHere, t)}</span>
    </Button>
  )
}
