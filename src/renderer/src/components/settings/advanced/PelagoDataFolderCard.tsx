// Settings, Storage: in which folder the company data lies, why a move was put off, and its report.
import { useCallback, useEffect, useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoDataMoveStatus } from '../../../../../shared/ztc-bots/pelago-data-move-contract'
import { putOffWords } from '../../../../../shared/ztc-bots/pelago-data-move-words'
import { PelagoDataBackup } from './PelagoDataBackup'
import { PelagoMovedDataFolder } from './PelagoMovedDataFolder'

export function PelagoDataFolderCard(): React.JSX.Element | null {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [status, setStatus] = useState<PelagoDataMoveStatus | null>(null)

  const load = useCallback((): void => {
    if (isWebClientLocation()) {
      return
    }
    void callRuntimeRpc<PelagoDataMoveStatus>(
      ownBotHost().target,
      'pelago.dataMove.status',
      {}
    ).then(
      (next) => {
        if (mountedRef.current) {
          setStatus(next)
        }
      },
      // An older host does not know the question; then there is nothing to show.
      () => undefined
    )
  }, [mountedRef])
  useEffect(load, [load])

  if (!status || status.state === 'not-used') {
    return null
  }
  return (
    <section
      data-pelago-data-folder=""
      className="rounded-lg border border-border/60 bg-card/60 px-4 py-3"
    >
      {status.state === 'waiting' ? (
        <div className="flex items-center justify-between gap-6">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-medium">{t('pelago.dataFolder.title', 'Data folder')}</h3>
            <p className="text-xs leading-relaxed text-pretty text-muted-foreground">
              {t('pelago.dataFolder.waiting', 'The company data is still in the old folder.')}{' '}
              {status.putOff ? putOffWords(t, status.putOff.reason) : null}{' '}
              {t('pelago.dataFolder.waitingNext', 'Pelago asks again at the next start.')}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shrink-0"
            onClick={() => void window.api.app.relaunch()}
          >
            {t('pelago.dataFolder.startNow', 'Restart and move')}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <PelagoMovedDataFolder summary={status.summary} hasBackup={status.old.state === 'kept'} />
          <PelagoDataBackup
            old={status.old}
            canPrepareEarlier={status.canPrepareEarlier}
            onChanged={load}
          />
        </div>
      )}
    </section>
  )
}
