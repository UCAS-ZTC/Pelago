// Channels & Cross-Department Working Groups (Squads) section for PelagoCompanySidebar with create + meta actions.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Hash, Loader2, Plus, SlidersHorizontal, Users } from 'lucide-react'
import { toast } from 'sonner'
import { LazyBotGroupMembersDialog } from '@/components/bots/lazy-bot-dialogs'
import { PelagoChannelMetaDialog } from '@/components/pelago-org/PelagoChannelMetaDialog'
import {
  fetchPelagoOrgState,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { refreshBotHost } from '@/lib/bot-catalog'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { orgTermForCount } from '../../../shared/ztc-bots/pelago-org-term-words'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'

function targetForHostId(hostId: ExecutionHostId): PelagoOrgRpcTarget {
  const parsed = parseExecutionHostId(hostId)
  return parsed?.kind === 'runtime'
    ? { kind: 'environment', environmentId: parsed.environmentId }
    : { kind: 'local' }
}

export function PelagoCompanySidebarChannelsSection({
  hostId,
  bots,
  groups,
  terms,
  activeView,
  resolvedActiveGroupId,
  onOpenGroup
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  groups: readonly BotGroup[]
  terms: ResolvedPelagoOrgTerminology
  activeView: string
  resolvedActiveGroupId: string | null
  onOpenGroup: (group: BotGroup) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [editingGroup, setEditingGroup] = useState<BotGroup | 'new' | null>(null)
  const [metaDialog, setMetaDialog] = useState<{
    group: BotGroup
    meta: PelagoGroupMetaRecord | null
    linkedDept: PelagoDepartmentRecord | null
    departments: readonly PelagoDepartmentRecord[]
  } | null>(null)
  const [loadingMetaGroupId, setLoadingMetaGroupId] = useState<string | null>(null)
  const loadingMetaRef = useRef(false)
  const mountedRef = useRef(true)
  const hostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const target = useMemo(() => targetForHostId(hostId), [hostId])

  const openChannelMeta = useCallback(
    async (group: BotGroup) => {
      if (loadingMetaRef.current) {
        return
      }
      const startedHost = hostId
      loadingMetaRef.current = true
      setLoadingMetaGroupId(group.id)
      await runWithFinally(
        async () => {
          try {
            const state = await fetchPelagoOrgState(target)
            if (!mountedRef.current || hostIdRef.current !== startedHost) {
              return
            }
            const departments = state.departments ?? []
            const groupMeta = state.groupMeta ?? []
            const meta = groupMeta.find((m) => m.groupId === group.id) ?? null
            const linkedDept = departments.find((d) => d.linkedGroupId === group.id) ?? null
            setMetaDialog({ group, meta, linkedDept, departments })
          } catch (err) {
            if (mountedRef.current && hostIdRef.current === startedHost) {
              toast.error(
                err instanceof Error
                  ? err.message
                  : t(
                      'ztc.team.sidebar.channelMetaLoadFailed',
                      'Could not load channel settings right now.'
                    )
              )
            }
          }
        },
        () => {
          loadingMetaRef.current = false
          if (mountedRef.current) {
            setLoadingMetaGroupId((current) => (current === group.id ? null : current))
          }
        }
      )
    },
    [hostId, t, target]
  )

  if (groups.length === 0 && bots.length < 2) {
    return null
  }

  const newSquadLabel = t('ztc.team.sidebar.newSquadNamed', 'New {{squad}}', {
    squad: terms.squadLabel
  })

  return (
    <>
      <section className="flex flex-col gap-1">
        <div className="flex items-center justify-between px-2">
          <span className="truncate text-3xs font-semibold uppercase tracking-wider text-sidebar-foreground/75">
            {t('pelago.sidebar.channelsAndSquads', 'Channels & {{squad}}', {
              squad: orgTermForCount(terms.squadLabel, 2, intlLocale)
            })}
          </span>
          {bots.length >= 2 ? (
            <button
              type="button"
              aria-label={newSquadLabel}
              title={newSquadLabel}
              onClick={() => setEditingGroup('new')}
              className="rounded p-0.5 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>

        {groups.length === 0 ? (
          <button
            type="button"
            onClick={() => setEditingGroup('new')}
            className="mx-0.5 flex items-center gap-2 rounded-xl border border-dashed border-sidebar-border px-2.5 py-1.5 text-left text-2xs font-medium text-sidebar-foreground/75 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Users className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{newSquadLabel}</span>
          </button>
        ) : (
          <div className="flex flex-col gap-0.5">
            {groups.map((group) => {
              const isActive = activeView === 'terminal' && resolvedActiveGroupId === group.id
              const memberCount = group.members.length + (group.remoteMembers?.length ?? 0)
              return (
                <ContextMenu key={`${group.hostId}:${group.id}`}>
                  <ContextMenuTrigger asChild>
                    <div
                      className={cn(
                        'group/row flex h-8 w-full items-center gap-1 rounded-lg pr-1 transition-colors',
                        isActive
                          ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/75'
                          : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                      )}
                    >
                      <button
                        type="button"
                        data-pelago-channel-row={group.id}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onOpenGroup(group)}
                        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-2xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                      >
                        <Hash className="size-3.5 shrink-0 opacity-75" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{group.name}</span>
                        {memberCount > 0 ? (
                          <span
                            className={cn(
                              'text-3xs tabular-nums',
                              isActive
                                ? 'text-sidebar-accent-foreground/90'
                                : 'text-sidebar-foreground/75'
                            )}
                          >
                            {memberCount}
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        disabled={loadingMetaGroupId !== null}
                        aria-label={t('ztc.team.sidebar.channelMetaMenu', 'Channel type & leader…')}
                        title={t('ztc.team.sidebar.channelMetaMenu', 'Channel type & leader…')}
                        onClick={(e) => {
                          e.stopPropagation()
                          void openChannelMeta(group)
                        }}
                        className={cn(
                          'flex size-6 shrink-0 items-center justify-center rounded transition-opacity hover:bg-sidebar-foreground/10 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:pointer-events-none disabled:opacity-50',
                          loadingMetaGroupId === group.id
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/row:opacity-100'
                        )}
                      >
                        {loadingMetaGroupId === group.id ? (
                          <Loader2
                            className="size-3 animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                        ) : (
                          <SlidersHorizontal className="size-3" aria-hidden />
                        )}
                      </button>
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem onSelect={() => void openChannelMeta(group)}>
                      {t('ztc.team.sidebar.channelMetaMenu', 'Channel type & leader…')}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => setEditingGroup(group)}>
                      {t('bots.groups.manageMembersMenu', 'Manage members…')}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              )
            })}
          </div>
        )}
      </section>

      {editingGroup ? (
        <React.Suspense fallback={null}>
          <LazyBotGroupMembersDialog
            group={editingGroup === 'new' ? undefined : editingGroup}
            scopeHostId={hostId}
            onClose={() => setEditingGroup(null)}
          />
        </React.Suspense>
      ) : null}

      <PelagoChannelMetaDialog
        group={metaDialog?.group ?? null}
        meta={metaDialog?.meta ?? null}
        linkedDepartment={metaDialog?.linkedDept ?? null}
        departments={metaDialog?.departments ?? []}
        bots={bots}
        terms={terms}
        target={target}
        onClose={() => setMetaDialog(null)}
        onSaved={async () => {
          setMetaDialog(null)
          emitBotsChangedWindowEvent(hostId, { kinds: ['org', 'bot', 'groups'] })
          await refreshBotHost(hostId).catch(() => undefined)
        }}
      />
    </>
  )
}
