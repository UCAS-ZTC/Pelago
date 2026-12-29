// Memory & Workspace tab panels for PelagoEmployeeContextDrawer.
import {
  BookOpen,
  Brain,
  Copy,
  FolderOpen,
  Network,
  Server,
  Sparkles,
  Terminal
} from 'lucide-react'
import { toast } from 'sonner'
import { botFolderDisplay } from '@/components/bots/bot-presentation'
import { useBotDescription } from '@/components/bots/bot-chat-persona'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import { useAppStore } from '@/store/index'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { PelagoEmployeeDeliverablesSection } from './PelagoEmployeeDeliverablesSection'
import { PelagoEmployeeRecentFiles } from './PelagoEmployeeRecentFiles'
import type { PelagoDrawerJumpFn } from './PelagoEmployeeOverviewTab'

export function PelagoEmployeeMemoryTab({
  bot,
  departmentName,
  onJump
}: {
  bot: Bot
  departmentName: string | null
  onJump: PelagoDrawerJumpFn
}): React.JSX.Element {
  const t = useTranslate()
  const description = useBotDescription(bot)

  return (
    <>
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <BookOpen className="size-3" aria-hidden />
          <span>{t('pelago.desk.charterLabel', 'Role Charter (SOUL.md)')}</span>
        </div>
        <div className="rounded-xl border border-border/80 bg-background/60 p-3 text-xs leading-relaxed text-foreground">
          {description ? (
            <p className="whitespace-pre-wrap break-words">{description}</p>
          ) : (
            <p className="text-2xs text-muted-foreground">
              {t(
                'pelago.desk.noCharterYet',
                'No custom SOUL.md summary yet. Give instructions in chat or add a charter in Shared Brain.'
              )}
            </p>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Brain className="size-3" aria-hidden />
          <span>{t('pelago.desk.memoryScope', 'Shared Context')}</span>
        </div>
        <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {departmentName
              ? t(
                  'pelago.desk.memoryScopeDept',
                  'Inherits company-wide conventions and {{dept}} shared memory automatically across sessions.',
                  { dept: departmentName }
                )
              : t(
                  'pelago.desk.memoryScopeCompany',
                  'Inherits company-wide conventions and shared memory automatically across sessions.'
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
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => onJump((s) => s.openSkillsPage())}
            >
              <Sparkles className="size-3" aria-hidden />
              <span>{t('pelago.nav.skills', 'Skills')}</span>
            </Button>
          </div>
        </div>
      </section>
    </>
  )
}

export function PelagoEmployeeWorkspaceTab({
  bot,
  target,
  hostLabel,
  worktreeId,
  offline,
  onJump,
  onAfterNavigate
}: {
  bot: Bot
  target: PelagoOrgRpcTarget
  hostLabel: string | null
  worktreeId: string | null
  offline: boolean
  onJump: PelagoDrawerJumpFn
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rawSlug = bot.folder?.trim() ?? ''
  const realFolderPath = useAppStore((state) =>
    bot.folderWorkspaceId
      ? (selectFolderWorkspaceOnHost(
          state,
          bot.folderWorkspaceId,
          bot.hostId
        )?.folderPath?.trim() ?? '')
      : ''
  )
  const folder =
    realFolderPath ||
    (rawSlug
      ? botFolderDisplay(rawSlug, bot.hostId === LOCAL_EXECUTION_HOST_ID ? undefined : false)
      : '')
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
  const openNewTerminal = useAppStore((s) => s.openNewTerminalTabInActiveWorkspace)

  const copyFolder = async () => {
    if (!folder) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(folder)
      toast.success(t('pelago.desk.copiedPath', 'Copied workspace path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  return (
    <>
      <PelagoEmployeeRecentFiles key={`files:${bot.hostId}:${bot.id}`} bot={bot} offline={offline} />

      <PelagoEmployeeDeliverablesSection
        key={`${bot.hostId}:${bot.id}`}
        bot={bot}
        target={target}
        offline={offline}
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
              {folder || '—'}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={!folder}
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
              disabled={offline || !activeGroupId}
              onClick={() => {
                if (!activeGroupId) {
                  return
                }
                void openNewTerminal(activeGroupId)
                  .then(() => onAfterNavigate?.())
                  .catch((err: unknown) =>
                    toast.error(err instanceof Error ? err.message : String(err))
                  )
              }}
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
            onClick={() => onJump((s) => s.openZtcDashboardPage('org'))}
          >
            <Network className="size-3" aria-hidden />
            <span>{t('pelago.nav.organization', 'Organization')}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onJump((s) => s.openArtifactsPage())}
          >
            <FolderOpen className="size-3" aria-hidden />
            <span>{t('pelago.nav.artifacts', 'Artifacts')}</span>
          </Button>
        </div>
      </section>
    </>
  )
}
