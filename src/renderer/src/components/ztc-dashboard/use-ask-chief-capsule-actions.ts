// Draft state, kept-secrets guard, dispatch submit, and chief resume actions for PelagoAskChiefCapsule.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { useKeptSecretsInput } from '@/lib/kept-secrets/use-kept-secrets-input'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { runAskChiefDirectiveSubmit } from './pelago-ask-chief-submit'
import {
  getAskChiefDraftSnapshot,
  getServerAskChiefDraftSnapshot,
  readAskChiefDraft,
  subscribeAskChiefDraft,
  writeAskChiefDraft
} from './pelago-dashboard-session-storage'

const TRAILING_COLON_RE = /[:\uFF1A]$/u

export function useAskChiefCapsuleActions({
  hostId,
  chiefBot,
  chiefLabel,
  target,
  offline,
  textareaRef,
  onDispatched
}: {
  hostId?: string
  chiefBot: Bot | null
  chiefLabel: string
  target: PelagoOrgRpcTarget
  offline: boolean
  textareaRef: RefObject<HTMLTextAreaElement | null>
  onDispatched: () => Promise<void>
}) {
  const t = useTranslate()
  const draftHostKey = hostId ?? 'default'
  const subscribeDraft = useCallback(
    (listener: () => void) => subscribeAskChiefDraft(draftHostKey, listener),
    [draftHostKey]
  )
  const getDraftSnapshot = useCallback(() => getAskChiefDraftSnapshot(draftHostKey), [draftHostKey])
  const { prompt } = useSyncExternalStore(
    subscribeDraft,
    getDraftSnapshot,
    getServerAskChiefDraftSnapshot
  )
  const setPrompt = useCallback(
    (next: string) => writeAskChiefDraft(draftHostKey, next, 'dispatch'),
    [draftHostKey]
  )
  const [submitting, setSubmitting] = useState(false)
  const [resuming, setResuming] = useState(false)
  const submittingRef = useRef(false)
  const resumingRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const keptSecrets = useKeptSecretsInput({
    scopeKey: `ask-chief:${draftHostKey}`,
    enabled:
      !isWebClientLocation() &&
      target.kind === 'local' &&
      chiefBot?.hostId === LOCAL_EXECUTION_HOST_ID,
    value: prompt,
    getValue: () => readAskChiefDraft(draftHostKey).prompt,
    setValue: setPrompt,
    inputRef: textareaRef,
    keepOnPaste: true
  })

  const offlineSendReason = t(
    'pelago.home.askChief.offlineCannotSend',
    'Offline — reconnect before sending a task.'
  )
  const offlineResumeReason = chiefBot
    ? t('pelago.home.askChief.offlineCannotResume', 'Offline — reconnect before resuming {{name}}.', {
        name: chiefBot.name
      })
    : offlineSendReason

  const handleResumeChief = async (): Promise<void> => {
    if (!chiefBot || resuming || resumingRef.current) {
      return
    }
    if (offline) {
      toast.warning(offlineResumeReason)
      return
    }
    resumingRef.current = true
    setResuming(true)
    await runWithFinally(
      async () => {
        let resumed = false
        try {
          await updateBot(chiefBot, { paused: false })
          resumed = true
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.home.askChief.resumeFailed', 'Failed to resume {{name}}.', {
                  name: chiefBot.name
                })
          )
        }
        if (resumed) {
          toast.success(
            t('pelago.home.askChief.resumedToast', 'Resumed {{name}}.', { name: chiefBot.name })
          )
          if (mountedRef.current) {
            await onDispatched().catch(() => undefined)
          }
        }
      },
      () => {
        resumingRef.current = false
        if (mountedRef.current) {
          setResuming(false)
        }
      }
    )
  }

  const dispatchSafeText = async (rawText: string): Promise<void> => {
    const trimmed = rawText.trim()
    if (!trimmed || !chiefBot || submitting || submittingRef.current) {
      return
    }
    if (offline) {
      toast.warning(offlineSendReason)
      return
    }
    if (TRAILING_COLON_RE.test(trimmed) && !trimmed.includes('\n')) {
      toast.warning(
        t('pelago.home.askChief.finishSentence', 'Finish the sentence first, then send it.')
      )
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    await runWithFinally(
      () =>
        runAskChiefDirectiveSubmit({
          submittedText: trimmed,
          // Always dispatch as a tracked task, including legacy drafts previously saved in chat mode.
          submittedMode: 'dispatch',
          draftHostKey,
          chiefBot,
          chiefLabel,
          target,
          t,
          isMounted: () => mountedRef.current,
          onDispatched
        }),
      () => {
        submittingRef.current = false
        if (mountedRef.current) {
          setSubmitting(false)
        }
      }
    )
  }

  const handleSubmit = (event?: React.FormEvent): void => {
    event?.preventDefault()
    const trimmed = prompt.trim()
    if ((!trimmed && !keptSecrets.busy) || !chiefBot || submitting || submittingRef.current) {
      return
    }
    if (offline) {
      toast.warning(offlineSendReason)
      return
    }
    if (chiefBot.paused) {
      toast.warning(
        t(
          'pelago.home.askChief.pausedToast',
          '{{name}} is currently paused. Resume first to send directives.',
          { name: chiefBot.name }
        )
      )
      return
    }
    if (!keptSecrets.busy && TRAILING_COLON_RE.test(trimmed) && !trimmed.includes('\n')) {
      toast.warning(
        t('pelago.home.askChief.finishSentence', 'Finish the sentence first, then send it.')
      )
      return
    }
    keptSecrets.guardSend((safeText) => {
      void dispatchSafeText(safeText)
    })
  }

  return {
    prompt,
    setPrompt,
    submitting,
    resuming,
    keptSecrets,
    offlineSendReason,
    offlineResumeReason,
    handleResumeChief,
    handleSubmit
  }
}
