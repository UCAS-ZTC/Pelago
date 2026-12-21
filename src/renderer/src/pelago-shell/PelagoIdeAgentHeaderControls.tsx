// Header reset 2-step confirmation control and active-editor file context chip for PelagoIdeAgentPanel.
import { useEffect, useRef, useState } from 'react'
import { Bot as BotIcon, Check, Copy, FileCode2, MessageSquarePlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { basename } from '@/lib/path'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'

const SYNTHETIC_DIFF_LABELS = new Set([
  'All Changes',
  'Uncommitted Changes',
  'Staged Changes',
  'Changes',
  'Untracked Files'
])

/** True only for editor tabs backed by an actual workspace file (excludes synthetic combined diffs, git graph, check details, conflict review). */
export function isRealWorkspaceFileTab(
  file: Pick<OpenFile, 'id' | 'mode' | 'diffSource' | 'relativePath'> | null | undefined
): boolean {
  if (!file || !file.relativePath.trim()) {
    return false
  }
  if (
    file.mode === 'git-graph' ||
    file.mode === 'check-details' ||
    file.mode === 'conflict-review'
  ) {
    return false
  }
  if (file.mode === 'diff') {
    if (
      file.diffSource === 'combined-all' ||
      file.diffSource === 'combined-uncommitted' ||
      file.diffSource === 'combined-branch' ||
      file.diffSource === 'combined-commit'
    ) {
      return false
    }
    if (file.id.includes('::all-diffs::') || SYNTHETIC_DIFF_LABELS.has(file.relativePath)) {
      return false
    }
  }
  return true
}

function copyTextWithExecCommand(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) {
    return false
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
    previousActive?.focus({ preventScroll: true })
  }
}

async function writeTextToClipboard(text: string): Promise<void> {
  const electronWrite = window.api?.ui?.writeClipboardText
  if (typeof electronWrite === 'function') {
    try {
      await electronWrite(text)
      return
    } catch {
      // Fall through to browser clipboard APIs if the Electron IPC bridge rejects.
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Unfocused Chromium documents reject async clipboard writes with NotAllowedError; fall back to execCommand.
    }
  }
  if (!copyTextWithExecCommand(text)) {
    throw new Error('Clipboard write unavailable')
  }
}

/** Two-step inline confirmation for resetting an active IDE agent session so accidental clicks never wipe chat history. */
export function PelagoIdeAgentResetControl({
  hasActiveSession,
  onConfirmReset,
  onConfirmingChange
}: {
  hasActiveSession: boolean
  onConfirmReset: () => void
  onConfirmingChange?: (confirming: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const onConfirmingChangeRef = useRef(onConfirmingChange)
  onConfirmingChangeRef.current = onConfirmingChange

  useEffect(() => {
    onConfirmingChangeRef.current?.(hasActiveSession && confirming)
  }, [confirming, hasActiveSession])

  useEffect(() => {
    return () => {
      onConfirmingChangeRef.current?.(false)
    }
  }, [])

  useEffect(() => {
    if (!hasActiveSession && confirming) {
      setConfirming(false)
    }
  }, [confirming, hasActiveSession])

  useEffect(() => {
    if (!confirming) {
      return
    }
    const timer = setTimeout(() => setConfirming(false), 5_000)
    return () => clearTimeout(timer)
  }, [confirming])

  if (hasActiveSession && confirming) {
    return (
      <div className="flex items-center gap-1" data-pelago-ide-agent-new-confirm-bar="">
        <Button
          type="button"
          size="xs"
          variant="destructive"
          data-pelago-ide-agent-new-confirm=""
          onClick={() => {
            setConfirming(false)
            onConfirmReset()
          }}
        >
          {t('pelago.ide.confirmNewChat', 'Start new?')}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          data-pelago-ide-agent-new-cancel=""
          onClick={() => setConfirming(false)}
        >
          {t('pelago.common.cancel', 'Cancel')}
        </Button>
      </div>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          data-pelago-ide-agent-new=""
          aria-label={t('pelago.ide.newAgentChat', 'New agent chat')}
          onClick={() => {
            if (hasActiveSession) {
              setConfirming(true)
              return
            }
            onConfirmReset()
          }}
        >
          <MessageSquarePlus className="size-3.5" aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {t('pelago.ide.newAgentChat', 'New agent chat')}
      </TooltipContent>
    </Tooltip>
  )
}

/** Subtle active-editor file chip shown during an active session so users know which file is open and can copy `@path`. */
export function PelagoIdeActiveFileChip({
  relativePath
}: {
  relativePath: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)
  const latestPathRef = useRef(relativePath)
  latestPathRef.current = relativePath

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    setCopied(false)
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = null
      }
    }
  }, [relativePath])

  if (!relativePath.trim() || SYNTHETIC_DIFF_LABELS.has(relativePath)) {
    return null
  }

  const handleCopyRef = () => {
    const requestedPath = relativePath
    const refText = `@${requestedPath}`
    void writeTextToClipboard(refText)
      .then(() => {
        if (!mountedRef.current || latestPathRef.current !== requestedPath) {
          return
        }
        setCopied(true)
        toast.success(
          t('pelago.ide.copiedAtFileRef', 'Copied {{ref}} — paste in chat to reference it.', {
            ref: refText
          })
        )
        if (copiedTimerRef.current !== null) {
          clearTimeout(copiedTimerRef.current)
        }
        copiedTimerRef.current = setTimeout(() => {
          copiedTimerRef.current = null
          if (mountedRef.current) {
            setCopied(false)
          }
        }, 1_800)
      })
      .catch(() => {
        if (mountedRef.current) {
          toast.error(t('pelago.ide.copyAtFileFailed', 'Could not copy file reference.'))
        }
      })
  }

  return (
    <div
      data-pelago-ide-active-file-chip=""
      className="flex shrink-0 items-center justify-between gap-2 border-b border-sidebar-border/70 bg-sidebar/50 px-2.5 py-1 text-3xs text-muted-foreground"
    >
      <div className="flex min-w-0 items-center gap-1.5" title={relativePath}>
        <FileCode2 className="size-3 shrink-0 text-primary/80" aria-hidden />
        <span className="shrink-0">{t('pelago.ide.activeFileLabel', 'Open file:')}</span>
        <code className="truncate font-mono text-sidebar-foreground/90">
          {basename(relativePath)}
        </code>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-pelago-ide-copy-file-ref=""
            onClick={handleCopyRef}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-sidebar-border bg-background/80 px-1.5 py-0.5 text-3xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            {copied ? (
              <Check className="size-2.5" aria-hidden />
            ) : (
              <Copy className="size-2.5" aria-hidden />
            )}
            <span>
              {copied
                ? t('pelago.ide.copiedAtFileShort', 'Copied')
                : t('pelago.ide.copyAtFile', 'Copy @file')}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t(
            'pelago.ide.activeFileContextHint',
            'Files are not auto-attached after Turn 1. Click to copy @path to mention this file.'
          )}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

/** Empty-state welcome block and quick starter prompts for PelagoIdeAgentPanel before Turn 1. */
export function PelagoIdeAgentEmptyWelcome({
  effectiveAgent,
  boundEmployeeName = null,
  quickPrompts,
  disabled,
  onSelectPrompt
}: {
  effectiveAgent: TuiAgent | null
  boundEmployeeName?: string | null
  quickPrompts: readonly string[]
  disabled: boolean
  onSelectPrompt: (prompt: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-5">
      <div className="mt-auto space-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-sidebar-border bg-sidebar-accent/55 px-2.5 py-0.5 text-3xs font-medium text-sidebar-foreground/85">
            <BotIcon className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate">
              {effectiveAgent
                ? getAgentLabel(effectiveAgent)
                : t('pelago.ide.noCodingAgent', 'No coding agent')}
            </span>
          </div>
          {boundEmployeeName ? (
            <div
              data-pelago-ide-welcome-bound-employee=""
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/35 bg-primary/10 px-2.5 py-0.5 text-3xs font-medium text-foreground"
            >
              <span className="truncate">
                {t('pelago.ide.employeeSelector.boundBadge', 'Employee: {{name}}', {
                  name: boundEmployeeName
                })}
              </span>
            </div>
          ) : null}
        </div>
        <h2 className="text-sm font-semibold tracking-tight text-sidebar-foreground">
          {t('pelago.ide.agentWelcomeTitle', 'Build, edit & review in this workspace')}
        </h2>
        <p className="text-xs leading-relaxed text-sidebar-foreground/70">
          {boundEmployeeName
            ? t(
                'pelago.ide.employeeSelector.welcomeDescBound',
                '{{name}} carries your company charter, department memory, and role conventions directly into this codebase.',
                { name: boundEmployeeName }
              )
            : t(
                'pelago.ide.agentWelcomeDesc',
                'Ask the coding agent to edit files, run checks, or review diffs. Switching to Company Mode keeps tasks running uninterrupted.'
              )}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        {quickPrompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={disabled}
            onClick={() => onSelectPrompt(prompt)}
            className="w-full cursor-pointer rounded-lg border border-sidebar-border/80 bg-background/60 px-3 py-2 text-left text-xs text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  )
}
