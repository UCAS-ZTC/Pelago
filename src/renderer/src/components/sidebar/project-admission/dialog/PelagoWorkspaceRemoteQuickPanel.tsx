// Unified Cursor-style Remote / Online workspace actions shown inside the Workspace Hub dialog.
import { useState, type ReactNode } from 'react'
import { ArrowUpRight, Cloud, Link2, Server, TerminalSquare } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  AddRemoteHostDialog,
  type AddRemoteHostMode
} from '../../host-admission/ssh/AddRemoteHostDialog'
import {
  openWslHostsExperimentalSetting,
  useWslHostsAcceptNewWork,
  useWslHostsPaused
} from '../../../../runtime/hosts/wsl/use-wsl-hosts-enabled'
import { getWslHostsPausedShortLabel } from '../../host-admission/wsl/wsl-host-row-status'

export function PelagoWorkspaceRemoteQuickPanel({
  hostSelector,
  hasRemoteHosts = false,
  onOpenHostBrowse,
  browseHostKind = 'local',
  actionsDisabled = false,
  onCloseParent
}: {
  hostSelector?: ReactNode
  hasRemoteHosts?: boolean
  onOpenHostBrowse?: () => void
  browseHostKind?: 'local' | 'runtime'
  actionsDisabled?: boolean
  onCloseParent?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [addRemoteHostMode, setAddRemoteHostMode] = useState<AddRemoteHostMode | null>(null)
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const wslHostsAcceptNewWork = useWslHostsAcceptNewWork()
  const wslHostsPaused = useWslHostsPaused()

  const rows = [
    {
      id: 'ssh',
      icon: TerminalSquare,
      title: t('pelago.workspaceHub.addSshTitle', 'Add SSH host'),
      description: t(
        'pelago.workspaceHub.addSshDesc',
        'Connect to a remote server or dev box via ~/.ssh/config or SSH credentials.'
      ),
      onClick: () => setAddRemoteHostMode('ssh')
    },
    {
      id: 'server',
      icon: Link2,
      title: t('pelago.workspaceHub.addServerTitle', 'Connect remote Pelago server'),
      description: t(
        'pelago.workspaceHub.addServerDesc',
        'Pair with Pelago running on another machine using an access link (no SSH required).'
      ),
      onClick: () => setAddRemoteHostMode('server')
    },
    ...(wslHostsAcceptNewWork
      ? [
          {
            id: 'wsl',
            icon: Server,
            title: t('pelago.workspaceHub.addWslTitle', 'Add WSL 2 distro'),
            description: t(
              'pelago.workspaceHub.addWslDesc',
              'Run a Pelago runtime inside a local Windows Subsystem for Linux distro.'
            ),
            onClick: () => setAddRemoteHostMode('wsl')
          }
        ]
      : [])
  ]

  return (
    <div className="space-y-3">
      {hasRemoteHosts ? hostSelector : null}

      {browseHostKind === 'runtime' && onOpenHostBrowse ? (
        <button
          type="button"
          disabled={actionsDisabled}
          onClick={onOpenHostBrowse}
          className="flex w-full items-center gap-3 rounded-md border border-input bg-background px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-foreground">
            <Server className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium leading-5">
              {t('pelago.workspaceHub.browseSelectedHost', 'Browse folders on selected host')}
            </span>
            <span className="block text-xs leading-4 text-muted-foreground">
              {t(
                'pelago.workspaceHub.browseSelectedHostDesc',
                'Open, clone, or create a workspace on the currently selected remote server.'
              )}
            </span>
          </span>
        </button>
      ) : null}

      <div className="overflow-hidden rounded-md border border-input bg-background">
        {rows.map((row, index) => {
          const Icon = row.icon
          return (
            <button
              key={row.id}
              type="button"
              onClick={row.onClick}
              className={`flex min-h-[3.25rem] w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 ${
                index > 0 ? 'border-t border-border/70' : ''
              }`}
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium leading-5 text-foreground">
                  {row.title}
                </span>
                <span className="block text-xs leading-4 text-muted-foreground">
                  {row.description}
                </span>
              </span>
            </button>
          )
        })}

        {cloudCompatEnabled ? (
          <button
            type="button"
            onClick={() => {
              onCloseParent?.()
              openSettingsTarget({
                pane: 'experimental',
                repoId: null,
                sectionId: 'ephemeral-vms'
              })
            }}
            className="flex min-h-[3.25rem] w-full items-center gap-3 border-t border-border/70 px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground">
              <Cloud className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium leading-5 text-foreground">
                {t('pelago.workspaceHub.cloudVmTitle', 'Configure Cloud VM')}
              </span>
              <span className="block text-xs leading-4 text-muted-foreground">
                {t(
                  'pelago.workspaceHub.cloudVmDesc',
                  'Manage ephemeral cloud VM recipes in Experimental settings.'
                )}
              </span>
            </span>
            <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        ) : null}
      </div>

      {!wslHostsAcceptNewWork && wslHostsPaused ? (
        <button
          type="button"
          onClick={() => {
            onCloseParent?.()
            openWslHostsExperimentalSetting()
          }}
          className="text-2xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {getWslHostsPausedShortLabel(t)}
        </button>
      ) : null}

      <p className="text-2xs leading-relaxed text-muted-foreground">
        {hasRemoteHosts
          ? t(
              'pelago.workspaceHub.sshHint',
              'Tip: Pick an existing SSH host above to connect directly, or pair a remote Pelago server to browse, clone, and create projects remotely.'
            )
          : t(
              'pelago.workspaceHub.sshHintEmpty',
              'No remote hosts connected yet. Add an SSH host or pair a remote Pelago server above to browse, clone, and open remote workspaces.'
            )}
      </p>

      <AddRemoteHostDialog mode={addRemoteHostMode} onOpenChange={setAddRemoteHostMode} />
    </div>
  )
}
