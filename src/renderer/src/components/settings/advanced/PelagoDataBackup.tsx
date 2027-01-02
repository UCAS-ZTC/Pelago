// The old folder after the move: changed files to take over, deleting it when nothing needs it, and the
// preparation for an earlier version.
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  PelagoDataMoveDeleted,
  PelagoDataMoveTaken,
  PelagoOldFolders
} from '../../../../../shared/ztc-bots/pelago-data-move-contract'

const CHANGES_SHOWN = 5

type Question = 'delete' | 'delete-for-good' | 'earlier'

export function PelagoDataBackup({
  old,
  canPrepareEarlier,
  onChanged
}: {
  old: PelagoOldFolders
  canPrepareEarlier: boolean
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [question, setQuestion] = useState<Question | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const act = async (work: () => Promise<void>): Promise<void> => {
    setIsBusy(true)
    try {
      await work()
    } catch {
      toast.error(t('pelago.dataFolder.takeFailed', 'The file could not be copied.'))
    }
    setIsBusy(false)
    onChanged()
  }

  const takeOver = (path: string): Promise<void> =>
    act(async () => {
      const taken = await callRuntimeRpc<PelagoDataMoveTaken>(
        ownBotHost().target,
        'pelago.dataMove.takeOver',
        { path }
      )
      if (taken.beside) {
        toast.success(
          t('pelago.dataFolder.takenBeside', 'Both versions are kept: {{name}}', {
            name: taken.path
          })
        )
      }
    })

  const deleteOld = (forGood: boolean): Promise<void> =>
    act(async () => {
      const { result } = await callRuntimeRpc<PelagoDataMoveDeleted>(
        ownBotHost().target,
        'pelago.dataMove.deleteOld',
        { forGood }
      )
      setQuestion(result === 'too-big' ? 'delete-for-good' : null)
      if (result === 'deleted') {
        toast.success(t('pelago.dataFolder.deleted', 'Backup deleted'))
      } else if (result === 'still-needed') {
        toast.info(
          t('pelago.dataFolder.deleteRefused', 'The backup is still needed and was not deleted.')
        )
      }
    })

  const prepareEarlier = (): Promise<void> =>
    act(async () => {
      await callRuntimeRpc(ownBotHost().target, 'pelago.dataMove.prepareEarlier', {})
      await window.api.app.relaunch()
    })

  const asked = {
    delete: {
      text: t('pelago.dataFolder.deleteConfirm', 'Delete these folders into the recycle bin?'),
      yes: t('pelago.dataFolder.delete', 'Delete backup'),
      run: () => deleteOld(false)
    },
    'delete-for-good': {
      text: t(
        'pelago.dataFolder.deleteForGood',
        'The recycle bin did not take the folders. Delete them for good?'
      ),
      yes: t('pelago.dataFolder.delete', 'Delete backup'),
      run: () => deleteOld(true)
    },
    earlier: {
      text: t(
        'pelago.dataFolder.prepareConfirm',
        'Pelago restarts and copies the newest data back into the old folder.'
      ),
      yes: t('pelago.dataFolder.restart', 'Restart'),
      run: prepareEarlier
    }
  }
  const changes = old.state === 'kept' ? old.changes : []
  const changed = old.state === 'kept' ? changes.length + old.moreChanges : 0
  return (
    <div className="space-y-3 text-xs">
      {changed > 0 ? (
        <div className="space-y-1.5">
          <p>
            {t(
              'pelago.dataFolder.backupChanged',
              '{{count}} files changed in the backup after the move.',
              { count: changed }
            )}
          </p>
          <ul className="space-y-1">
            {changes.slice(0, CHANGES_SHOWN).map(({ path, canTake }) => (
              <li key={path} className="flex items-center justify-between gap-3">
                <span className="truncate font-mono" title={path}>
                  {path}
                </span>
                {canTake ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={() => void takeOver(path)}
                  >
                    {t('pelago.dataFolder.takeOver', 'Take over')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {question ? (
        <div role="alertdialog" className="flex items-center justify-between gap-4">
          <p className="text-pretty">{asked[question].text}</p>
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={isBusy}
              onClick={() => setQuestion(null)}
            >
              {t('pelago.dataFolder.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant={question === 'earlier' ? 'default' : 'destructive'}
              disabled={isBusy}
              onClick={() => void asked[question].run()}
            >
              {asked[question].yes}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {old.state === 'kept' && old.canDelete ? (
            <>
              <span className="text-muted-foreground">
                {t(
                  'pelago.dataFolder.deletable',
                  'The backup is no longer needed and can be deleted.'
                )}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setQuestion('delete')}
              >
                {t('pelago.dataFolder.delete', 'Delete backup')}
              </Button>
            </>
          ) : null}
          {canPrepareEarlier ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="-ml-2 text-muted-foreground"
              onClick={() => setQuestion('earlier')}
            >
              {t('pelago.dataFolder.prepareEarlier', 'Prepare for the earlier version')}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  )
}
