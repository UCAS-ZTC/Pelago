// The newest files in an employee's folder, first in the Files tab: what they made in a chat is here too.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { callBotRpc, useStableBotRef } from '@/lib/bot-hosts'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroupSharedFileEntry } from '../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { useBotLiveStatus } from './PelagoSidebarRosterRows'
import { PelagoWarRoomFileList } from './PelagoWarRoomFileList'
import { SHARED_FILE_TIME, useSharedFileActions } from './use-shared-file-actions'

type RecentFiles = { files: BotGroupSharedFileEntry[]; truncated: boolean }

export function PelagoEmployeeRecentFiles({
  bot,
  offline
}: {
  bot: Bot
  offline: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mountedRef = useMountedRef()
  const seqRef = useRef(0)
  const botRef = useStableBotRef(bot)
  const isLocalHost = botRef.hostId === LOCAL_EXECUTION_HOST_ID
  const working = useBotLiveStatus(bot) === 'working'
  const [recent, setRecent] = useState<RecentFiles | 'failed' | null>(null)
  const { copyPath, openFile, revealFile } = useSharedFileActions(isLocalHost)
  const formatter = useMemo(() => uiDateTimeFormat(SHARED_FILE_TIME, intlLocale), [intlLocale])

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    const next = await callBotRpc<RecentFiles>(botRef, 'bots.files.recent', {
      botId: botRef.id
    }).catch(() => 'failed' as const)
    if (mountedRef.current && seqRef.current === seq) {
      setRecent(next)
    }
  }, [botRef, mountedRef])

  // Again when a turn starts or ends: a file made in it is there as soon as the answer is.
  useEffect(() => {
    if (!offline) {
      void load()
    }
  }, [load, offline, working])

  if (offline || recent === null) {
    return null
  }
  return (
    <section data-pelago-employee-recent-files="" className="space-y-2">
      <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
        <FileText className="size-3 shrink-0" aria-hidden />
        <span>{t('pelago.desk.recentFiles', 'Recent files')}</span>
      </div>
      <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-2.5">
        {recent === 'failed' ? (
          <p className="px-1 py-1 text-2xs text-muted-foreground">
            {t('pelago.desk.recentFilesFailed', 'Could not list the files just now.')}
          </p>
        ) : recent.files.length === 0 ? (
          <p className="px-1 py-1 text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.desk.recentFilesEmpty',
              'No files yet. Documents, tables and slides this employee makes appear here.'
            )}
          </p>
        ) : (
          <>
            <PelagoWarRoomFileList
              files={recent.files}
              isLocalHost={isLocalHost}
              formatter={formatter}
              onOpenFile={(entry) => void openFile(entry)}
              onRevealFile={(entry) => void revealFile(entry)}
              onCopyPath={(path) => void copyPath(path)}
            />
            {recent.truncated ? (
              <p className="px-1 text-3xs text-muted-foreground">
                {t('pelago.warroom.filesTruncated', 'Showing the most recently updated files.')}
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
