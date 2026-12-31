import { Minus } from 'lucide-react'
import type { ChangelogData } from '../../../../../shared/updater/update-status-types'
import { getReleaseNotesUrlForVersion } from '../../../../../shared/updater/release-channel'
import { Button } from '../../ui/button'
import { Progress } from '../../ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { ContinuityNote } from './UpdateAvailableCardContent'

/** Small on purpose: the news was read before the download began, and this card stays for minutes. */
export function UpdateDownloadingContent({
  version,
  percent,
  changelog,
  onCollapse,
  showReleaseNotes
}: {
  version: string
  percent: number
  changelog: ChangelogData | null
  onCollapse: () => void
  showReleaseNotes: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const releaseNotesUrl =
    changelog?.release.releaseNotesUrl ?? getReleaseNotesUrlForVersion(version)
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold break-words">
          {t('updates.card.downloadingTitle', 'Downloading Pelago v{{version}}', { version })}
        </h3>
        <MinimizeButton onClick={onCollapse} />
      </div>
      <Progress value={percent} className="h-1.5" />
      <ContinuityNote />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <p className="tabular-nums">
          {t('auto.components.UpdateCard.downloadingPercent', 'Downloading... {{percent}}%', {
            percent
          })}
        </p>
        {showReleaseNotes && releaseNotesUrl && (
          <button
            type="button"
            className="underline hover:text-foreground"
            onClick={(event) => openAppHttpLink(releaseNotesUrl, { event })}
          >
            {t('auto.components.UpdateCard.aad383aecc', 'Release notes')}
          </button>
        )}
      </div>
    </div>
  )
}

function MinimizeButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      variant="ghost"
      size="icon"
      className="-m-2 size-7 min-h-[44px] min-w-[44px] shrink-0"
      onClick={onClick}
      aria-label={t('updates.card.minimize', 'Minimize')}
    >
      <Minus className="size-3.5" />
    </Button>
  )
}

export function UpdateReadyToInstallContent({
  version,
  requiredByTeam,
  requiredByOrca,
  onRestart,
  onClose
}: {
  version: string
  requiredByTeam?: boolean
  requiredByOrca?: boolean
  onRestart: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {t('auto.components.UpdateCard.17412483da', 'Ready to Install')}
        </h3>
        {!requiredByTeam && <MinimizeButton onClick={onClose} />}
      </div>
      <p className="text-sm text-muted-foreground">
        {requiredByOrca
          ? t(
              'updates.emergencyRequired.summary',
              'Pelago {{version}} is required. Restart to update.',
              { version }
            )
          : requiredByTeam
            ? t(
                'updates.teamRequired.summary',
                'Your team requires Pelago {{version}}. Restart to update.',
                { version }
              )
            : t(
                'auto.components.UpdateCard.6714206e5a',
                "Pelago v{{value0}} is downloaded. Restart when you're ready.",
                { value0: version }
              )}
      </p>
      <Button variant="default" size="sm" onClick={onRestart} className="w-full">
        {t('auto.components.UpdateCard.68b235d264', 'Restart to Update')}
      </Button>
    </div>
  )
}
