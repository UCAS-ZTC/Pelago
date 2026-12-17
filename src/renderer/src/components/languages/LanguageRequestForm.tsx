import { useRef, useState } from 'react'
import { ArrowLeft, Copy, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { track } from '@/diagnostics/telemetry/telemetry'
import { useAppStore } from '@/store/index'
import { PELAGO_NEW_ISSUE_URL } from '../../../../shared/ztc-bots/pelago-release-notes'
import { openHelpLink } from '../sidebar/chrome/help-link-open'
import { onboardingLanguageMetadata } from '../onboarding/onboarding-language-telemetry'

/** The picker's footer row; flat like the other dialogs' footers. Shared with the request form. */
export const LANGUAGE_PICKER_FOOTER_CLASS =
  '@container flex items-center justify-between gap-2 px-5 pt-3 pb-5'

function buildLanguageRequestIssue(language: string): { text: string; url: string } {
  const title = `Language request: ${language}`
  const body = `Please consider adding UI language support for **${language}** in Pelago.`
  const url = `${PELAGO_NEW_ISSUE_URL}?${new URLSearchParams({ title, body }).toString()}`
  return { text: `${title}\n\n${body}`, url }
}

/** Replaces the picker's list and footer, so the form's own actions are the only action row. */
export function LanguageRequestForm({
  onBack,
  onDone,
  onboarding,
  initialDraft = ''
}: {
  onBack: () => void
  onDone: () => void
  onboarding: boolean
  initialDraft?: string
}): React.JSX.Element {
  const t = useTranslate()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const [draft, setDraft] = useState(initialDraft)
  const [status, setStatus] = useState<'idle' | 'pending' | 'error' | 'success'>('idle')
  const [errorDetail, setErrorDetail] = useState<string | null>(null)
  const [openedIssue, setOpenedIssue] = useState(false)
  const pending = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  const copyRequestOnly = async (): Promise<void> => {
    const request = draft.trim()
    if (!request) {
      input.current?.focus()
      return
    }
    const { text } = buildLanguageRequestIssue(request)
    try {
      await window.api?.ui?.writeClipboardText?.(text)
      toast.success(
        t('pelago.languages.requestCopied', 'Copied language request to clipboard.')
      )
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const submit = async (): Promise<void> => {
    const request = draft.trim()
    if (!request) {
      // Why: the submit button stays enabled; an empty submit points at the field instead.
      input.current?.focus()
      return
    }
    if (pending.current) {
      return
    }
    pending.current = true
    setStatus('pending')
    setErrorDetail(null)
    setOpenedIssue(false)

    // Standalone Pelago: copy the request and open UCAS-ZTC/Pelago GitHub Issues instead of hitting disabled upstream feedback endpoints.
    if (!cloudCompatEnabled) {
      try {
        const { text, url } = buildLanguageRequestIssue(request)
        try {
          await window.api?.ui?.writeClipboardText?.(text)
        } catch {
          // Opening GitHub Issues with prefilled query params still succeeds even if clipboard fails.
        }
        openHelpLink(url, { destination: 'system' })
        setOpenedIssue(true)
        setStatus('success')
        if (onboarding) {
          track('onboarding_language_requested', onboardingLanguageMetadata())
        }
      } catch (err: unknown) {
        setErrorDetail(err instanceof Error ? err.message : null)
        setStatus('error')
      }
      pending.current = false
      return
    }

    try {
      const result = await window.api.feedback.submit({
        feedback: `Language request: ${request}`,
        submitAnonymously: true,
        githubLogin: null,
        githubEmail: null
      })
      if (result.ok) {
        setStatus('success')
        if (onboarding) {
          track('onboarding_language_requested', onboardingLanguageMetadata())
        }
      } else {
        setErrorDetail(result.error?.trim() || null)
        setStatus('error')
      }
    } catch (err: unknown) {
      setErrorDetail(err instanceof Error ? err.message : null)
      setStatus('error')
    }
    pending.current = false
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-col gap-2 px-5 pb-5">
        <Label htmlFor="language-request">
          {t('onboarding.language.requestPrompt', 'Which language would you like Pelago to support?')}
        </Label>
        <Input
          ref={input}
          id="language-request"
          autoFocus
          maxLength={80}
          value={draft}
          placeholder={t('languages.requestPlaceholder', 'e.g. Polski, Tiếng Việt')}
          disabled={status === 'pending' || status === 'success'}
          onChange={(event) => {
            setDraft(event.target.value)
            setStatus('idle')
            setErrorDetail(null)
          }}
        />
        {!cloudCompatEnabled && status !== 'success' ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'pelago.languages.requestGitHubHint',
              'Copies your language request and opens a prefilled issue on UCAS-ZTC/Pelago.'
            )}
          </p>
        ) : null}
        {status === 'success' && (
          <p role="status" className="text-xs text-muted-foreground">
            {openedIssue
              ? t(
                  'pelago.languages.requestOpenedIssue',
                  'Language request copied and Pelago GitHub Issues opened.'
                )
              : t('languages.requestRecorded', 'Language request recorded.')}
          </p>
        )}
        {status === 'error' && (
          <p role="alert" className="text-xs text-destructive">
            {errorDetail ??
              t('onboarding.language.requestError', 'Could not record your request. Try again.')}
          </p>
        )}
      </div>
      <div className={LANGUAGE_PICKER_FOOTER_CLASS}>
        <Button type="button" size="sm" variant="ghost" className="-ml-2.5" onClick={onBack}>
          <ArrowLeft />
          {t('onboarding.language.back', 'Languages')}
        </Button>
        <div className="flex items-center gap-1.5">
          {!cloudCompatEnabled && status !== 'success' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={status === 'pending' || draft.trim().length === 0}
              onClick={() => void copyRequestOnly()}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              {t('pelago.feedback.copyButton', 'Copy text')}
            </Button>
          ) : null}
          {status === 'success' ? (
            <Button type="button" size="sm" variant="outline" onClick={onDone}>
              {t('languages.done', 'Done')}
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={status === 'pending'}>
              {cloudCompatEnabled ? (
                t('onboarding.language.requestAction', 'Request language')
              ) : (
                <>
                  {t('pelago.languages.openRequestIssue', 'Open GitHub Issue')}
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}
