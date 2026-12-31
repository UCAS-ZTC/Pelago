import React, { useEffect, useRef, useState } from 'react'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { agentCliUpdateHostTarget } from '@/store/slices/runtime-host-updates/agent-cli-updates'
import { agentCliUpdateStartable } from '../../../../../shared/agent-launch/installation/agent-cli-update-runs'
import { requestSkillFreshnessUpdateDialog } from '../../skills/freshness/skill-freshness-update-dialog'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import { runAgentCliUpdateRow, type AgentCliUpdateGroup } from '../updates/AgentCliUpdateList'
import {
  summarizeAttention,
  type AttentionHeadline,
  type AttentionUpdateFact
} from './attention-summary'
import type { AttentionUpdateId, AttentionUpdateNotice } from './attention-update-notices'
import {
  StatusBarAttentionPopoverBody,
  type AttentionHostRow,
  type AttentionPopoverActions
} from './StatusBarAttentionPopover'
import {
  StatusBarAttentionTrigger,
  type StatusBarAttentionVariant
} from './StatusBarAttentionTrigger'
import { useStatusBarAttention, type AttentionHost } from './use-status-bar-attention'
import type { RestartContinueAdmission } from '../../native-chat-recovery/offers/native-chat-restart-action-turn'

export type StatusBarAttentionInput = Readonly<{
  hosts: readonly AttentionHostRow[]
  notices: readonly AttentionUpdateNotice[]
  cliGroups: readonly AgentCliUpdateGroup[]
  cliFact: AttentionUpdateFact | null
}>

/** What the pill does when a row is pressed. Resume and Retry report what the computer's
 *  occurrence did with the action; the pill closes only when it was taken. */
export type StatusBarAttentionHandlers = Readonly<{
  onOpen: () => void
  onShowHost: (key: string) => void
  onResumeHost: (key: string) => RestartContinueAdmission
  onRetryHost: (key: string) => RestartContinueAdmission
  /** One admission per computer that had agents to resume, so none is skipped silently. */
  onResumeAll: () => readonly HostAdmission[]
  onOpenUpdate: (id: AttentionUpdateId) => void
  onUpdateCli: AttentionPopoverActions['onUpdateCli']
  onUpdateAllClis: () => void
}>

export type HostAdmission = Readonly<{ key: string; admission: RestartContinueAdmission }>

/** Refused computers, each with the revision it had then; a later publication (the other action
 *  settling, or the occurrence being replaced) ends its Busy mark. */
const NO_BUSY: ReadonlyMap<string, string> = new Map()

/** When a row's control goes away under focus (a partial Resume all, a CLI that starts updating),
 *  focus moves to the first remaining row action, or the popover itself, instead of the page. */
function keepFocusInside(content: HTMLElement | null, last: HTMLElement | null): void {
  if (!content || document.activeElement !== document.body) {
    return
  }
  if (last?.isConnected && content.contains(last)) {
    last.focus()
    return
  }
  const next = content.querySelector<HTMLElement>('[data-attention-row-action]:not(:disabled)')
  ;(next ?? content).focus()
}

function OpenablePill({
  input,
  headline,
  dot,
  handlers,
  align = 'end',
  side = 'top',
  variant = 'pill'
}: {
  input: StatusBarAttentionInput
  headline: AttentionHeadline
  dot: boolean
  handlers: StatusBarAttentionHandlers
  align?: 'start' | 'end'
  side?: 'top' | 'bottom' | 'right'
  variant?: StatusBarAttentionVariant
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  // Computers that refused a Resume or Retry while this popover was open.
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(NO_BUSY)
  const contentRef = useRef<HTMLDivElement>(null)
  const busy = new Set(
    input.hosts.filter((host) => refused.get(host.key) === host.revision).map((host) => host.key)
  )
  const lastFocused = useRef<HTMLElement | null>(null)
  // A CLI failure dialog opened from a row closes back onto that row.
  const modalOpen = useAppStore((state) => state.activeModal !== 'none')
  // Runs after rows re-render, which may remove the focused button.
  useEffect(() => {
    if (open) {
      keepFocusInside(contentRef.current, lastFocused.current)
    }
  })
  useEffect(() => {
    if (!open || modalOpen) {
      return
    }
    // After the dialog's own focus restore, which runs on a timer as it unmounts.
    const timer = window.setTimeout(() => keepFocusInside(contentRef.current, lastFocused.current))
    return () => window.clearTimeout(timer)
  }, [open, modalOpen])
  const setPopoverOpen = (next: boolean): void => {
    setOpen(next)
    setRefused(NO_BUSY)
    if (next) {
      // The popover owns focus now; an earlier hover or focus must not reopen the tooltip.
      setTooltipOpen(false)
    }
  }
  const closing =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A): void => {
      setPopoverOpen(false)
      run(...args)
    }
  // Closes only when every computer took it; a busy one keeps the popover open and says so.
  const settle = (admissions: readonly HostAdmission[]): void => {
    const busyKeys = admissions.filter((entry) => entry.admission === 'busy')
    if (busyKeys.length === 0 && admissions.some((entry) => entry.admission === 'accepted')) {
      setPopoverOpen(false)
      return
    }
    const next = new Map(refused)
    for (const { key } of busyKeys) {
      const host = input.hosts.find((candidate) => candidate.key === key)
      if (host) {
        next.set(key, host.revision)
      }
    }
    setRefused(next)
  }
  const actions: AttentionPopoverActions = {
    onShowHost: closing(handlers.onShowHost),
    onResumeHost: (key) => settle([{ key, admission: handlers.onResumeHost(key) }]),
    onRetryHost: (key) => settle([{ key, admission: handlers.onRetryHost(key) }]),
    onResumeAll: () => settle(handlers.onResumeAll()),
    onOpenUpdate: closing(handlers.onOpenUpdate),
    // Updating a CLI keeps the list open, as its own popover did, so progress stays in view.
    onUpdateCli: handlers.onUpdateCli,
    onUpdateAllClis: handlers.onUpdateAllClis
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          handlers.onOpen()
        }
        setPopoverOpen(next)
      }}
    >
      {/* Always controlled; it stays closed while the popover is open, so the two never overlap. */}
      <StatusBarAttentionTrigger
        headline={headline}
        dot={dot}
        variant={variant}
        open={open}
        tooltipOpen={tooltipOpen}
        onTooltipOpenChange={setTooltipOpen}
      />
      <PopoverContent
        ref={contentRef}
        tabIndex={-1}
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLElement) {
            lastFocused.current = event.target
          }
        }}
        // A CLI's failure dialog opens over the popover; it stays open underneath, so closing the
        // dialog returns focus to the row that opened it.
        onInteractOutside={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[role="dialog"], [role="alertdialog"]')
          ) {
            event.preventDefault()
          }
        }}
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side={side}
        align={align}
        sideOffset={6}
        collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
        aria-label={t('statusBar.attention.popoverLabel', 'Agents and updates')}
        // Hidden, not closed, under a dialog it opened, so the dialog is never covered.
        className={`w-80 max-w-[calc(100vw-1rem)] ${modalOpen ? 'invisible' : ''}`}
      >
        {/* Why a wrapper: the popover owns its own styling; the scroll box lives inside it. */}
        <div className="max-h-[min(32rem,var(--radix-popover-content-available-height))] overflow-y-auto scrollbar-sleek">
          <StatusBarAttentionPopoverBody
            hosts={input.hosts}
            notices={input.notices}
            cliGroups={input.cliGroups}
            busy={busy}
            actions={actions}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** One pill at the bar's right edge: the most pressing agent count, a dot for anything else.
 *  Nothing renders when nothing waits, which also drops the popover's open state, so new
 *  attention never reopens it on its own. */
export function StatusBarAttentionPillPresenter({
  input,
  handlers,
  align = 'end',
  side = 'top',
  variant = 'pill'
}: {
  input: StatusBarAttentionInput
  handlers: StatusBarAttentionHandlers
  align?: 'start' | 'end'
  side?: 'top' | 'bottom' | 'right'
  variant?: StatusBarAttentionVariant
}): React.JSX.Element | null {
  const { headline, dot } = summarizeAttention(
    input.hosts.map((host) => host.summary),
    input.cliFact ? [...input.notices, input.cliFact] : input.notices
  )
  return headline ? (
    <OpenablePill
      input={input}
      headline={headline}
      dot={dot}
      handlers={handlers}
      align={align}
      side={side}
      variant={variant}
    />
  ) : null
}

function openUpdate(id: AttentionUpdateId): void {
  const state = useAppStore.getState()
  if (id === 'app') {
    state.setUpdateCardCollapsed(false)
  } else if (id === 'servers') {
    state.setRemoteServerUpdateDialogOpen(true)
  } else {
    requestSkillFreshnessUpdateDialog()
  }
}

function startHost(
  host: AttentionHost | undefined,
  pick: (summary: AttentionHost['summary']) => readonly string[]
): RestartContinueAdmission {
  return host ? host.store.startNativeChatRestartContinue(pick(host.summary)) : 'gone'
}

/** Each row runs the action its old status item had. Also drives the real-occurrence fixture. */
export function attentionHandlers(
  hosts: readonly AttentionHost[],
  cliGroups: readonly AgentCliUpdateGroup[]
): StatusBarAttentionHandlers {
  const hostByKey = (key: string) => hosts.find((host) => host.key === key)
  return {
    // A CLI the user updated in a terminal clears once its host is asked again.
    onOpen: () => {
      const { checkAgentCliUpdatesOnOpen } = useAppStore.getState()
      for (const group of cliGroups) {
        void checkAgentCliUpdatesOnOpen(agentCliUpdateHostTarget(group.hostKey))
      }
    },
    onShowHost: (key) => void hostByKey(key)?.store.reopenNativeChatRestartOffer(),
    // The occurrence itself says whether it took the action; it never queues or re-sends one.
    onResumeHost: (key) => startHost(hostByKey(key), (summary) => summary.pendingIds),
    onRetryHost: (key) => startHost(hostByKey(key), (summary) => summary.retryIds),
    // Every computer with agents to resume gets exactly one attempt.
    onResumeAll: () =>
      hosts
        .filter((host) => host.summary.pendingIds.length > 0)
        .map((host) => ({
          key: host.key,
          admission: startHost(host, (summary) => summary.pendingIds)
        })),
    onOpenUpdate: openUpdate,
    onUpdateCli: runAgentCliUpdateRow,
    onUpdateAllClis: () => {
      cliGroups
        .flatMap((group) => group.rows)
        .filter(agentCliUpdateStartable)
        .forEach(runAgentCliUpdateRow)
    }
  }
}

/** Replaces the resume and update status items. */
export function StatusBarAttentionPill({
  align = 'end',
  side = 'top',
  variant = 'pill'
}: {
  align?: 'start' | 'end'
  side?: 'top' | 'bottom' | 'right'
  variant?: StatusBarAttentionVariant
} = {}): React.JSX.Element | null {
  const attention = useStatusBarAttention()
  return (
    <StatusBarAttentionPillPresenter
      input={attention}
      handlers={attentionHandlers(attention.hosts, attention.cliGroups)}
      align={align}
      side={side}
      variant={variant}
    />
  )
}
