import { useTranslation } from 'react-i18next'
import type { ChangelogData } from '../../../../../shared/updater/update-status-types'
import { Button } from '../../ui/button'
import { NoticeCloseButton } from '../../ui/notice-close-button'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { useTranslate } from '@/i18n/use-translate'
import { localizedRelease } from '@/lib/release-note-language'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { ReleaseSummary } from './ReleaseSummary'

function isAnimatedGif(url: string | undefined): boolean {
  return typeof url === 'string' && url.toLowerCase().endsWith('.gif')
}

/** A package manager owns this install: the release is real but Pelago can never apply it here. */
function ExternallyManagedNote(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      {t(
        'auto.components.UpdateCard.7f1a4c9e02',
        'Your system package manager installed Pelago, so update it from there — Pelago cannot install this release itself.'
      )}
    </p>
  )
}

/** What an update does to running work; chats keep their agents only where the terminal host does. */
function ContinuityNote(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      {isWindowsUserAgent()
        ? t(
            'auto.components.UpdateCard.b1d867f4fb',
            "Your terminal sessions won't be interrupted during the update."
          )
        : t(
            'auto.components.UpdateCard.2d6c3703a9',
            "Your terminal sessions and most chats won't be interrupted during the update."
          )}
    </p>
  )
}

export function UpdateAvailableRichContent({
  version,
  release,
  releasesBehind,
  prefersReducedMotion,
  mediaFailed,
  mediaLoaded,
  onMediaError,
  onMediaLoad,
  onUpdate,
  onClose,
  externallyManaged = false
}: {
  version: string
  release: NonNullable<ChangelogData['release']>
  releasesBehind: number | null
  prefersReducedMotion: boolean
  mediaFailed: boolean
  mediaLoaded: boolean
  onMediaError: () => void
  onMediaLoad: () => void
  onUpdate: () => void
  onClose: () => void
  externallyManaged?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { i18n } = useTranslation()
  const words = localizedRelease(release, i18n.resolvedLanguage ?? i18n.language)
  const showMedia =
    release.mediaUrl && !mediaFailed && !(prefersReducedMotion && isAnimatedGif(release.mediaUrl))
  return (
    <div className="flex flex-col gap-3 p-4">
      <NoticeCloseButton
        label={t('updates.card.close', 'Close update details')}
        onClick={onClose}
      />
      <h3 className="text-sm font-semibold">
        {t('updates.card.availableTitle', 'Pelago v{{version}} is available', { version })}
      </h3>
      {showMedia && (
        <div className="relative overflow-hidden rounded-md">
          {!mediaLoaded && (
            <div
              className="w-full bg-muted/50 animate-pulse rounded-md"
              style={{ aspectRatio: '16/9' }}
            />
          )}
          <img
            src={release.mediaUrl}
            alt=""
            className={`w-full rounded-md ${mediaLoaded ? '' : 'absolute inset-0'}`}
            style={!mediaLoaded ? { visibility: 'hidden' } : undefined}
            onError={onMediaError}
            onLoad={onMediaLoad}
          />
        </div>
      )}
      <ReleaseSummary version={version} title={words.title} description={words.description} />
      {releasesBehind !== null && releasesBehind > 1 && (
        <button
          type="button"
          className="text-xs text-muted-foreground/70 underline hover:text-foreground self-start"
          onClick={(event) => openAppHttpLink(release.releaseNotesUrl, { event })}
        >
          {t(
            'auto.components.UpdateCard.moreSinceLastUpdate',
            '+{{count}} more since your last update',
            { count: releasesBehind - 1 }
          )}
        </button>
      )}
      <button
        type="button"
        className="text-xs text-muted-foreground underline hover:text-foreground self-start"
        onClick={(event) => openAppHttpLink(release.releaseNotesUrl, { event })}
      >
        {t('auto.components.UpdateCard.aad383aecc', 'Release notes')}
      </button>
      {externallyManaged ? <ExternallyManagedNote /> : <ContinuityNote />}
      {!externallyManaged && (
        <Button variant="default" size="sm" onClick={onUpdate} className="w-full cursor-pointer">
          {t('auto.components.UpdateCard.ec8fe71cfc', 'Update')}
        </Button>
      )}
    </div>
  )
}

export function UpdateAvailableSimpleContent({
  version,
  releaseUrl,
  onUpdate,
  onClose,
  externallyManaged = false
}: {
  version: string
  releaseUrl?: string
  onUpdate: () => void
  onClose: () => void
  externallyManaged?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2.5 p-3.5">
      <NoticeCloseButton
        label={t('updates.card.close', 'Close update details')}
        onClick={onClose}
      />
      <h3 className="text-sm font-semibold">
        {t('auto.components.UpdateCard.9abc59f814', 'Update Available')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t('auto.components.UpdateCard.05ad78a6d1', 'Pelago v{{value0}} is ready.', {
          value0: version
        })}
      </p>
      {externallyManaged ? <ExternallyManagedNote /> : <ContinuityNote />}
      {releaseUrl && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground self-start"
          onClick={(event) => openAppHttpLink(releaseUrl, { event })}
        >
          {t('auto.components.UpdateCard.44324ef542', 'Release notes')}
        </button>
      )}
      {!externallyManaged && (
        <Button
          variant="default"
          size="sm"
          onClick={onUpdate}
          className="mt-0.5 w-full cursor-pointer"
        >
          {t('auto.components.UpdateCard.ec8fe71cfc', 'Update')}
        </Button>
      )}
    </div>
  )
}
