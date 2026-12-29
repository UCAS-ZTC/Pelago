// Multi-thread switcher dropdown + "+ New Thread" button for PelagoIdeAgentPanel header.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Check, ChevronDown, GitBranch, Loader2, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  scheduleDelayedUndoDelete,
  usePendingDeletedChatKeys
} from '@/lib/agent-session/chat-deletion/use-delayed-undo-chat-delete'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PelagoIdeAgentThreadRecord } from './pelago-ide-agent-session-registry'

function useWorkingThreadSessionIds(
  threads: readonly PelagoIdeAgentThreadRecord[],
  target: RuntimeClientTarget | null
): ReadonlySet<string> {
  const sessionIds = useMemo(
    () => threads.map((item) => item.sessionId).filter((id): id is string => Boolean(id)),
    [threads]
  )
  const feed = useMemo(
    () => (target ? getStructuredAgentSessionStatusFeed(target) : null),
    [target]
  )
  useEffect(() => (feed ? feed.activate() : undefined), [feed])

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!feed || sessionIds.length === 0) {
        return () => {}
      }
      const unsubscribes = sessionIds.map((id) => feed.subscribeSession(id, listener))
      return () => unsubscribes.forEach((fn) => fn())
    },
    [feed, sessionIds]
  )

  const workingKey = useSyncExternalStore(
    subscribe,
    () => {
      if (!feed) {
        return ''
      }
      const snap = feed.getSnapshot()
      return sessionIds.filter((id) => snap.get(id)?.status === 'working').join('\n')
    },
    () => ''
  )

  return useMemo(() => new Set(workingKey ? workingKey.split('\n') : []), [workingKey])
}

export function PelagoIdeThreadSwitcher({
  threads,
  activeThread,
  target,
  disabled = false,
  onSelectThread,
  onNewThread,
  onRenameThread,
  onDeleteThread
}: {
  threads: readonly PelagoIdeAgentThreadRecord[]
  activeThread: PelagoIdeAgentThreadRecord | null
  target: RuntimeClientTarget | null
  disabled?: boolean
  onSelectThread: (threadId: string) => void
  onNewThread: () => void
  onRenameThread: (threadId: string, title: string) => void
  onDeleteThread: (threadId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const pendingDeletedKeys = usePendingDeletedChatKeys()
  const visibleThreads = useMemo(
    () => threads.filter((item) => !pendingDeletedKeys.has(`ide-thread:${item.threadId}`)),
    [pendingDeletedKeys, threads]
  )
  const workingIds = useWorkingThreadSessionIds(visibleThreads, target)

  const effectiveActiveThread =
    activeThread && !pendingDeletedKeys.has(`ide-thread:${activeThread.threadId}`)
      ? activeThread
      : (visibleThreads[0] ?? null)

  const headerTitle =
    effectiveActiveThread?.title.trim() ||
    t('pelago.ide.agentTitle', 'AI Coding Agent')

  const commitRename = (threadId: string): void => {
    const trimmed = renameDraft.trim()
    setRenamingThreadId(null)
    if (trimmed) {
      onRenameThread(threadId, trimmed)
    }
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            data-pelago-ide-thread-switcher=""
            aria-label={t('pelago.ide.threads.switcherAria', 'Switch conversation thread')}
            className="flex min-w-0 max-w-full flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-sidebar-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:opacity-50"
          >
            <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-foreground">
              {headerTitle}
            </span>
            {effectiveActiveThread?.executionTarget === 'worktree' && effectiveActiveThread.targetBranch ? (
              <span className="inline-flex max-w-20 shrink-0 items-center gap-0.5 rounded bg-primary/12 px-1 py-0.5 font-mono text-3xs text-primary">
                <GitBranch className="size-2.5 shrink-0" aria-hidden />
                <span className="truncate">{effectiveActiveThread.targetBranch}</span>
              </span>
            ) : null}
            {visibleThreads.length > 1 ? (
              <span className="shrink-0 rounded-full bg-sidebar-accent px-1.5 py-0.2 text-3xs text-muted-foreground tabular-nums">
                {visibleThreads.length}
              </span>
            ) : null}
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={6}
          data-pelago-ide-thread-list=""
          className="w-76 max-w-[calc(100vw-2rem)]"
        >
          <div className="p-1.5">
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
              {t('pelago.ide.threads.historyHeading', 'Thread History')}
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onNewThread()
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-3xs font-medium text-primary hover:bg-primary/10"
            >
              <Plus className="size-3" aria-hidden />
              <span>{t('pelago.ide.threads.newThread', 'New Thread')}</span>
            </button>
          </div>

          {visibleThreads.length === 0 ? (
            <div className="px-2 py-4 text-center text-2xs text-muted-foreground">
              {t('pelago.ide.threads.emptyHistory', 'No threads yet. Send a message to start.')}
            </div>
          ) : (
            <div className="scrollbar-sleek flex max-h-64 flex-col gap-0.5 overflow-y-auto">
              {visibleThreads.map((thread) => {
                const isActive = activeThread?.threadId === thread.threadId
                const isRenaming = renamingThreadId === thread.threadId
                const isWorking = Boolean(thread.sessionId && workingIds.has(thread.sessionId))
                const label =
                  thread.title.trim() || t('pelago.ide.threads.newThreadDefault', 'New Thread')
                const modeTag =
                  thread.agentMode === 'ask'
                    ? t('pelago.ide.modeAskShort', 'Ask')
                    : thread.agentMode === 'plan'
                      ? t('pelago.ide.modePlanShort', 'Plan')
                      : t('pelago.ide.modeAgentShort', 'Agent')
                return (
                  <div
                    key={thread.threadId}
                    data-pelago-ide-thread-item={thread.threadId}
                    className={cn(
                      'group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors',
                      isActive ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
                    )}
                  >
                    {isRenaming ? (
                      <input
                        type="text"
                        autoFocus
                        data-pelago-ide-thread-rename-input={thread.threadId}
                        aria-label={t('pelago.ide.threads.renameAria', 'Rename thread')}
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRename(thread.threadId)}
                        onKeyDown={(e) => {
                          if (isImeOwnedKeyboardEvent(e.nativeEvent)) {
                            return
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            commitRename(thread.threadId)
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            setRenamingThreadId(null)
                          }
                        }}
                        className="h-6 min-w-0 flex-1 rounded border border-border bg-background px-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(thread.threadId)
                          setOpen(false)
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left focus-visible:outline-none"
                      >
                        {isWorking ? (
                          <Loader2
                            className="size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                            aria-label={t('pelago.ide.threads.runningBg', 'Running in background')}
                          />
                        ) : isActive ? (
                          <Check className="size-3 shrink-0 text-primary" aria-hidden />
                        ) : (
                          <span className="size-3 shrink-0" aria-hidden />
                        )}
                        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                        {thread.executionTarget === 'worktree' && thread.targetBranch ? (
                          <span className="max-w-16 shrink-0 truncate rounded bg-primary/10 px-1 py-0.2 font-mono text-3xs text-primary">
                            {thread.targetBranch}
                          </span>
                        ) : null}
                        <span className="shrink-0 rounded bg-muted px-1 py-0.2 text-3xs text-muted-foreground">
                          {modeTag}
                        </span>
                      </button>
                    )}

                    {!isRenaming ? (
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          data-pelago-ide-thread-rename={thread.threadId}
                          aria-label={t('pelago.ide.threads.rename', 'Rename thread')}
                          onClick={(e) => {
                            e.stopPropagation()
                            setRenamingThreadId(thread.threadId)
                            setRenameDraft(label)
                          }}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
                        >
                          <Pencil className="size-3" aria-hidden />
                        </button>
                        <button
                          type="button"
                          data-pelago-ide-thread-delete={thread.threadId}
                          aria-label={t('pelago.ide.threads.delete', 'Delete thread')}
                          onClick={(e) => {
                            e.stopPropagation()
                            scheduleDelayedUndoDelete({
                              key: `ide-thread:${thread.threadId}`,
                              label,
                              onCommitDelete: () => onDeleteThread(thread.threadId)
                            })
                          }}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2 className="size-3" aria-hidden />
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
          </div>
        </PopoverContent>
      </Popover>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            data-pelago-ide-agent-new-thread=""
            aria-label={t('pelago.ide.threads.newThread', 'New Thread')}
            onClick={onNewThread}
          >
            <Plus className="size-3.5" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t('pelago.ide.threads.newThread', 'New Thread')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
