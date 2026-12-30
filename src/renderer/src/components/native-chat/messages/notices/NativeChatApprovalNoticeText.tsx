// Renders notice prose, keeping a shell approval's raw command behind hover/expand when a plain-language purpose is shown.
import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoApprovalNotice } from '../../../../../../shared/agent-session/journal/pelago-approval-notice'
import { describeApprovalWaitNotice } from './pelago-approval-wait-notice-i18n'

export function NativeChatApprovalNoticeText({
  text,
  rawText,
  approvalNotice
}: {
  text: string
  rawText?: string
  approvalNotice?: PelagoApprovalNotice
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const command =
    rawText &&
    (approvalNotice?.purpose || approvalNotice?.boundary || approvalNotice?.boundaryDetail)
      ? describeApprovalWaitNotice(rawText.trim(), t, approvalNotice)?.command
      : undefined
  if (!command) {
    return <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{text}</p>
  }
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="min-w-0 whitespace-pre-wrap break-words" title={command}>
          {text}
        </p>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? (
            <ChevronDown aria-hidden="true" className="size-3" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3" />
          )}
          <span>
            {expanded
              ? t('pelago.direct.hideApprovalCommand', 'Hide command')
              : t('pelago.direct.showApprovalCommand', 'View command')}
          </span>
        </button>
      </div>
      {expanded ? (
        <pre className="scrollbar-sleek max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-xs text-foreground">
          {command}
        </pre>
      ) : null}
    </div>
  )
}
