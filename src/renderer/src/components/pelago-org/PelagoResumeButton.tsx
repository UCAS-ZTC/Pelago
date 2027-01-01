// Has the work resumed that the end of the app cut off; drawn only while a task waits for that.
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { resumeCutChats } from '../native-chat-recovery/offers/native-chat-resume-cut-chats'

export function PelagoResumeButton({
  target,
  sessionIds,
  size = 'xs'
}: {
  target: RuntimeClientTarget
  sessionIds: readonly string[] | null | undefined
  size?: 'xs' | 'toolbar'
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!sessionIds?.length) {
    return null
  }
  return (
    <Button
      type="button"
      size={size}
      variant="default"
      data-pelago-resume={sessionIds.length}
      onClick={() => resumeCutChats(target, sessionIds, t)}
    >
      <RotateCcw className={size === 'xs' ? 'size-3 shrink-0' : 'size-3.5'} aria-hidden />
      <span>{t('pelago.resume.action', 'Resume')}</span>
    </Button>
  )
}
