import type React from 'react'
import { AlertCircle } from 'lucide-react'
import { Trans } from 'react-i18next'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'

export const ACCOUNT_DELETION_SUPPORT_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'

export type AccountDeletionPreviewErrorReason = 'rate-limited' | 'reconnect-required' | 'failed'
export type AccountDeletionSubmitFailure =
  | 'rate-limited'
  | 'already-frozen'
  | 'before-freeze'
  | 'after-freeze'
  | 'unknown-outcome'

export function SupportLink(): React.JSX.Element {
  const t = useTranslate()
  return (
    <a
      href={ACCOUNT_DELETION_SUPPORT_URL}
      target="_blank"
      rel="noreferrer"
      className="text-foreground underline underline-offset-2 transition-opacity hover:opacity-80"
    >
      {t('pelago.settings.deleteAccount.supportLabel', 'Pelago Support')}
    </a>
  )
}

export function AccountDeletionErrorNotice({
  title,
  detail
}: {
  title: string
  detail: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg border border-border bg-muted/20 px-3.5 py-3"
    >
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium leading-5">{title}</p>
        <p className="mt-0.5 text-xs leading-[18px] text-muted-foreground">{detail}</p>
      </div>
    </div>
  )
}

export function AccountDeletionPreviewErrorNotice({
  reason
}: {
  reason: AccountDeletionPreviewErrorReason
}): React.JSX.Element {
  const t = useTranslate()
  const title =
    reason === 'rate-limited'
      ? t('settings.deleteAccount.error.rateLimitedTitle', 'Too many requests')
      : reason === 'reconnect-required'
        ? t('settings.deleteAccount.error.expiredTitle', 'Session expired')
        : t('settings.deleteAccount.error.previewTitle', 'Couldn’t check your account')
  const detail =
    reason === 'rate-limited' ? (
      t('settings.deleteAccount.error.rateLimitedDetail', 'Wait a minute and try again.')
    ) : reason === 'reconnect-required' ? (
      t(
        'settings.deleteAccount.error.expiredDetail',
        'Sign in again to check your account. If you started a deletion, check your email.'
      )
    ) : (
      <Trans
        i18n={i18n}
        i18nKey="pelago.settings.deleteAccount.error.previewDetail"
        defaults="Try again, or contact <support>Pelago Support</support>."
        components={{ support: <SupportLink /> }}
      />
    )
  return <AccountDeletionErrorNotice title={title} detail={detail} />
}

export function AccountDeletionSubmitFailureNotice({
  failure
}: {
  failure: AccountDeletionSubmitFailure
}): React.JSX.Element {
  const t = useTranslate()
  if (failure === 'rate-limited') {
    return (
      <AccountDeletionErrorNotice
        title={t('settings.deleteAccount.error.rateLimitedTitle', 'Too many requests')}
        detail={t(
          'settings.deleteAccount.error.startRateLimitedDetail',
          'Nothing was changed. Wait a minute and try again.'
        )}
      />
    )
  }
  if (failure === 'already-frozen') {
    return (
      <AccountDeletionErrorNotice
        title={t('settings.deleteAccount.error.alreadyFrozenTitle', 'Account already locked')}
        detail={
          <Trans
            i18n={i18n}
            i18nKey="pelago.settings.deleteAccount.error.alreadyFrozenDetail"
            defaults="Contact <support>Pelago Support</support> for help."
            components={{ support: <SupportLink /> }}
          />
        }
      />
    )
  }
  if (failure === 'after-freeze') {
    return (
      <AccountDeletionErrorNotice
        title={t(
          'settings.deleteAccount.error.afterFreezeTitle',
          'Deletion started, but hit a problem'
        )}
        detail={
          <Trans
            i18n={i18n}
            i18nKey="pelago.settings.deleteAccount.error.afterFreezeDetail"
            defaults="We’ve been notified. Check your email or contact <support>Pelago Support</support>."
            components={{ support: <SupportLink /> }}
          />
        }
      />
    )
  }
  if (failure === 'unknown-outcome') {
    return (
      <AccountDeletionErrorNotice
        title={t('settings.deleteAccount.error.unknownOutcomeTitle', 'Couldn’t confirm deletion')}
        detail={
          <Trans
            i18n={i18n}
            i18nKey="pelago.settings.deleteAccount.error.unknownOutcomeDetail"
            defaults="Check your email or check again before retrying. Questions: <support>Pelago Support</support>."
            components={{ support: <SupportLink /> }}
          />
        }
      />
    )
  }
  return (
    <AccountDeletionErrorNotice
      title={t('settings.deleteAccount.error.startTitle', 'Couldn’t start deletion')}
      detail={
        <Trans
          i18n={i18n}
          i18nKey="pelago.settings.deleteAccount.error.startDetail"
          defaults="Nothing was changed. Try again, or contact <support>Pelago Support</support>."
          components={{ support: <SupportLink /> }}
        />
      }
    />
  )
}
