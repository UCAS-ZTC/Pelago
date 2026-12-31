import React, { useLayoutEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Github, Tag } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import { stripClientEnvironmentFooter } from '../../../../../shared/feedback/client-environment-info'
import {
  PELAGO_ISSUES_URL,
  PELAGO_NEW_ISSUE_URL,
  PELAGO_RELEASES_URL
} from '../../../../../shared/ztc-bots/pelago-release-notes'
import { openHelpLink } from '../chrome/help-link-open'
import { useSidebarFeedbackEnvironmentPrefill } from './use-sidebar-feedback-environment-prefill'

const MAX_ENCODED_ISSUE_URL_CHARS = 2000

type SidebarFeedbackDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function buildPelagoIssueUrl(body: string): { url: string; prefilled: boolean } {
  const candidate = `${PELAGO_NEW_ISSUE_URL}?${new URLSearchParams({ body }).toString()}`
  if (candidate.length > MAX_ENCODED_ISSUE_URL_CHARS) {
    return { url: PELAGO_NEW_ISSUE_URL, prefilled: false }
  }
  return { url: candidate, prefilled: true }
}

export function SidebarFeedbackDialog({
  open,
  onOpenChange
}: SidebarFeedbackDialogProps): React.JSX.Element {
  const t = useTranslate()
  const feedback = useAppStore((s) => s.feedbackDraft.feedback)
  const setFeedbackDraft = useAppStore((s) => s.setFeedbackDraft)
  const clearFeedbackDraft = useAppStore((s) => s.clearFeedbackDraft)
  const [isOpening, setIsOpening] = useState(false)
  const openingRef = useRef(false)
  const openRef = useRef(open)
  useLayoutEffect(() => {
    openRef.current = open
  }, [open])
  const mountedRef = useMountedRef()
  const feedbackTextareaRef = useRef<HTMLTextAreaElement>(null)

  const setFeedback = React.useCallback(
    (updater: (current: string) => string) => {
      setFeedbackDraft({ feedback: updater(useAppStore.getState().feedbackDraft.feedback) })
    },
    [setFeedbackDraft]
  )

  useSidebarFeedbackEnvironmentPrefill({
    open,
    feedback,
    setFeedback,
    textareaRef: feedbackTextareaRef,
    mountedRef
  })

  const userText = stripClientEnvironmentFooter(feedback).trim()

  const handleCopyOnly = async (): Promise<void> => {
    const trimmed = feedback.trim()
    if (!trimmed) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(trimmed)
      toast.success(
        t('pelago.feedback.copied', 'Copied feedback and environment info to clipboard.')
      )
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const handleOpenGitHubIssue = async (
    event: React.MouseEvent<HTMLButtonElement>
  ): Promise<void> => {
    if (openingRef.current) {
      return
    }
    const trimmed = feedback.trim()
    if (!trimmed || !userText) {
      toast.warning(
        t(
          'auto.components.sidebar.SidebarFeedbackDialog.a2fd890d9e',
          'Please enter feedback before submitting.'
        )
      )
      return
    }
    openingRef.current = true
    setIsOpening(true)
    await runWithFinally(
      async () => {
        let copied = false
        try {
          await window.api.ui.writeClipboardText(trimmed)
          copied = true
        } catch {
          copied = false
        }
        if (!mountedRef.current || !openRef.current) {
          return
        }
        const { url, prefilled } = buildPelagoIssueUrl(trimmed)
        openHelpLink(url, { event, destination: 'system' })
        if (copied || prefilled) {
          toast.success(
            copied
              ? t(
                  'pelago.feedback.openedWithCopy',
                  'Feedback copied to clipboard and Pelago GitHub Issues opened. Paste screenshots directly in the issue editor.'
                )
              : t('pelago.feedback.opened', 'Opened Pelago GitHub Issues in your browser.')
          )
          if (
            stripClientEnvironmentFooter(useAppStore.getState().feedbackDraft.feedback).trim() ===
            userText
          ) {
            clearFeedbackDraft()
          }
          onOpenChange(false)
        } else {
          toast.warning(
            t(
              'pelago.feedback.openedKeepDraft',
              'Opened Pelago GitHub Issues. Your draft was kept because clipboard copy failed and the text was too long to prefill.'
            )
          )
        }
      },
      () => {
        openingRef.current = false
        if (mountedRef.current) {
          setIsOpening(false)
        }
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="form"
        scrollable
        busy={isOpening}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          feedbackTextareaRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f', 'Send Feedback')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.feedback.description',
              'Feedback stays local until you submit an issue on UCAS-ZTC/Pelago. Nothing is sent to any external server.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2 rounded-md border border-border/70 bg-muted/30 p-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(event) => openHelpLink(PELAGO_ISSUES_URL, { event, destination: 'system' })}
          >
            <Github className="size-3.5" />
            {t('auto.components.sidebar.SidebarFeedbackDialog.d245c4ef6c', 'GitHub issues')}
            <ExternalLink className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(event) => openHelpLink(PELAGO_RELEASES_URL, { event, destination: 'system' })}
          >
            <Tag className="size-3.5" />
            {t('pelago.feedback.releases', 'Releases')}
            <ExternalLink className="size-3.5" />
          </Button>
        </div>

        <textarea
          ref={feedbackTextareaRef}
          value={feedback}
          onChange={(event) => setFeedbackDraft({ feedback: event.target.value })}
          placeholder={t(
            'auto.components.sidebar.SidebarFeedbackDialog.d46ddd66fc',
            'What could we improve?'
          )}
          rows={7}
          className="min-h-32 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        />

        <p className="text-xs text-muted-foreground">
          {t(
            'pelago.feedback.screenshotHint',
            'Clicking below copies your note (plus app version/OS footer) and opens a GitHub issue where you can review and paste screenshots directly.'
          )}
        </p>

        <DialogFooter
          start={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleCopyOnly()}
              disabled={feedback.trim() === ''}
            >
              <Copy className="size-3.5" />
              {t('pelago.feedback.copyButton', 'Copy text')}
            </Button>
          }
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isOpening}
          >
            {t('auto.components.sidebar.SidebarFeedbackDialog.8bf619e4cf', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={(event) => void handleOpenGitHubIssue(event)}
            disabled={isOpening || userText === ''}
          >
            <Github className="size-3.5" />
            {t('pelago.feedback.openIssueButton', 'Open GitHub Issue')}
            <ExternalLink className="size-3.5" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
