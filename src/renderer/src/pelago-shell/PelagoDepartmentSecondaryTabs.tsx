// Memory & Workspace/Artifacts tab panels for PelagoDepartmentContextDrawer.
import { useMemo, useState } from 'react'
import {
  BookOpen,
  Brain,
  Copy,
  FolderOpen,
  MessageSquarePlus,
  Network,
  Server,
  Terminal,
  Zap
} from 'lucide-react'
import { toast } from 'sonner'
import { botErrorMessage, botFolderDisplay } from '@/components/bots/bot-presentation'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { startBotGroupThread } from '@/lib/bot-group-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { ChannelPurposeEditor } from './PelagoChannelPurposeEditor'
import { PelagoDepartmentArtifactsSection } from './PelagoDepartmentArtifactsSection'
import { PelagoDepartmentFilesSection } from './PelagoDepartmentFilesSection'
import {
  DEPARTMENT_MEMORY_INJECTION_LIMIT,
  DepartmentMemoryEditor
} from './PelagoDepartmentMemoryEditor'
import type { PelagoDrawerJumpFn } from './PelagoEmployeeOverviewTab'

export { DEPARTMENT_MEMORY_INJECTION_LIMIT }

function safeOrgTarget(hostId: BotGroup['hostId']): PelagoOrgRpcTarget | null {
  try {
    return botHostTarget(hostId)
  } catch {
    return null
  }
}

export function PelagoDepartmentMemoryTab({
  group,
  linkedDept,
  groupMeta,
  groupMetaLoaded = true,
  offline,
  onJump
}: {
  group?: BotGroup
  linkedDept?: PelagoDepartmentRecord | null
  groupMeta?: PelagoGroupMetaRecord | null
  groupMetaLoaded?: boolean
  offline?: boolean
  onJump: PelagoDrawerJumpFn
}): React.JSX.Element {
  const t = useTranslate()
  const hostId = group?.hostId ?? LOCAL_EXECUTION_HOST_ID
  const target = useMemo(() => safeOrgTarget(hostId), [hostId])

  return (
    <>
      {linkedDept && group ? (
        <DepartmentMemoryEditor
          key={`${group.hostId}:${linkedDept.deptId}`}
          dept={linkedDept}
          hostId={group.hostId}
          target={target}
          offline={Boolean(offline)}
        />
      ) : group ? (
        <ChannelPurposeEditor
          key={`${group.hostId}:${group.id}`}
          group={group}
          groupMeta={groupMeta ?? null}
          groupMetaLoaded={groupMetaLoaded}
          target={target}
          offline={Boolean(offline)}
        />
      ) : null}

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Brain className="size-3" aria-hidden />
          <span>{t('pelago.desk.memoryScope', 'Shared Context')}</span>
        </div>
        <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.warroom.memoryHint',
              'Every member in this channel shares company-wide conventions and team memory entries managed in Shared Brain.'
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                onJump((s) => {
                  s.setZtcSharedHubTab('memory')
                  s.openZtcDashboardPage('shared')
                })
              }
            >
              <Brain className="size-3" aria-hidden />
              <span>{t('pelago.nav.sharedBrain', 'Shared Brain')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() =>
                onJump((s) => {
                  s.setZtcSharedHubTab('instructions')
                  s.openZtcDashboardPage('shared')
                })
              }
            >
              <BookOpen className="size-3" aria-hidden />
              <span>{t('pelago.desk.sharedInstructions', 'Instructions')}</span>
            </Button>
          </div>
        </div>
      </section>
    </>
  )
}

export function PelagoDepartmentWorkspaceTab({
  group,
  roomGroup,
  sameHostBots,
  hostLabel,
  worktreeId,
  offline,
  onJump,
  onAfterNavigate
}: {
  group: BotGroup
  roomGroup?: BotGroup
  sameHostBots?: readonly Bot[]
  hostLabel: string | null
  worktreeId: string | null
  offline: boolean
  onJump: PelagoDrawerJumpFn
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [startingThread, setStartingThread] = useState(false)
  const openNewTerminal = useAppStore((s) => s.openNewTerminalTabInActiveWorkspace)
  const activeGroupId = useAppStore((state) => {
    if (!worktreeId) {
      return undefined
    }
    const groups = state.groupsByWorktree[worktreeId]
    if (!groups || groups.length === 0) {
      return undefined
    }
    const preferred = state.activeGroupIdByWorktree[worktreeId]
    return preferred && groups.some((entry) => entry.id === preferred) ? preferred : groups[0]?.id
  })
  const realFolderPath = useAppStore(
    (state) =>
      selectFolderWorkspaceOnHost(
        state,
        group.folderWorkspaceId,
        group.hostId
      )?.folderPath?.trim() ?? ''
  )
  // Avoid stamping the local Windows %USERPROFILE% prefix onto remote macOS/Linux hosts when folderPath isn't loaded yet.
  const folderPath =
    realFolderPath ||
    (group.folder
      ? botFolderDisplay(group.folder, group.hostId === LOCAL_EXECUTION_HOST_ID ? undefined : false)
      : '')

  const copyFolder = async () => {
    if (!folderPath) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(folderPath)
      toast.success(t('pelago.desk.copiedPath', 'Copied workspace path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const handleStartThread = async () => {
    if (startingThread || offline || group.members.length === 0) {
      return
    }
    setStartingThread(true)
    await runWithFinally(
      async () => {
        try {
          await startBotGroupThread(group)
          onAfterNavigate?.()
        } catch (error: unknown) {
          toast.error(botErrorMessage(error))
        }
      },
      () => {
        setStartingThread(false)
      }
    )
  }

  const handleOpenTerminal = async () => {
    if (!activeGroupId || offline) {
      return
    }
    try {
      await openNewTerminal(activeGroupId)
      onAfterNavigate?.()
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const activeThreadId = useMemo(() => {
    if (!roomGroup || roomGroup === group || roomGroup.members.length === 0 || !group.threads?.length) {
      return undefined
    }
    const matched = group.threads.find(
      (thread) =>
        thread.members.length === roomGroup.members.length &&
        thread.members.every((member, idx) => member.sessionId === roomGroup.members[idx]?.sessionId)
    )
    return matched?.id
  }, [group, roomGroup])

  return (
    <>
      <PelagoDepartmentFilesSection
        key={`${group.hostId}:${group.id}:${activeThreadId ?? 'root'}`}
        group={group}
        threadId={activeThreadId}
        offline={offline}
      />

      <PelagoDepartmentArtifactsSection
        group={group}
        roomGroup={roomGroup}
        sameHostBots={sameHostBots}
        worktreeId={worktreeId}
        offline={offline}
        onJump={onJump}
      />

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <FolderOpen className="size-3" aria-hidden />
          <span>{t('pelago.desk.workspaceDir', 'Workspace Directory')}</span>
        </div>
        <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
          {hostLabel ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Server className="size-3" aria-hidden />
                <span>{t('pelago.desk.hostLabel', 'Host')}</span>
              </span>
              <span className="truncate text-2xs font-medium text-foreground">{hostLabel}</span>
            </div>
          ) : null}
          <div className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-2.5 py-2">
            <span className="min-w-0 flex-1 break-all font-mono text-3xs text-foreground">
              {folderPath || '—'}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={!folderPath}
              aria-label={t('pelago.desk.copyPathAria', 'Copy workspace path')}
              onClick={() => void copyFolder()}
            >
              <Copy className="size-3" aria-hidden />
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={offline || group.members.length === 0 || startingThread}
              onClick={() => void handleStartThread()}
            >
              <MessageSquarePlus className="size-3" aria-hidden />
              <span>{t('pelago.warroom.newThreadShort', 'New thread')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={offline || !activeGroupId}
              onClick={() => void handleOpenTerminal()}
            >
              <Terminal className="size-3" aria-hidden />
              <span>{t('pelago.desk.openTerminal', 'Open terminal')}</span>
            </Button>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Network className="size-3" aria-hidden />
          <span>{t('pelago.desk.relatedViews', 'Related Views')}</span>
        </div>
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-border/80 bg-background/60 p-3">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onJump((s) => s.openArtifactsPage())}
          >
            <FolderOpen className="size-3" aria-hidden />
            <span>{t('pelago.nav.artifacts', 'Artifacts')}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onJump((s) => s.openZtcDashboardPage('org'))}
          >
            <Network className="size-3" aria-hidden />
            <span>{t('pelago.nav.organization', 'Organization')}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onJump((s) => s.openZtcDashboardPage('events'))}
          >
            <Zap className="size-3" aria-hidden />
            <span>{t('pelago.nav.events', 'Events')}</span>
          </Button>
        </div>
      </section>
    </>
  )
}
