import { ArrowUpRight, Cloud, Link2, Loader2, Server, TerminalSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type {
  SshConfigHostSummary,
  SshConnectionState,
  SshTarget
} from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import type { WslHostDistro } from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { wslDistroStateLabel } from '../wsl/wsl-host-distro-model'

export function RemoteQuickConnectHostLists({
  targets,
  configHosts,
  totalSshCount,
  hostFilter,
  sshStates,
  wsl2Distros,
  busyKey,
  onHostFilterChange,
  onConnectTarget,
  onConnectConfigHost,
  onConnectWsl
}: {
  targets: readonly SshTarget[]
  configHosts: readonly SshConfigHostSummary[]
  totalSshCount: number
  hostFilter: string
  sshStates: ReadonlyMap<string, SshConnectionState>
  wsl2Distros: readonly WslHostDistro[]
  busyKey: string | null
  onHostFilterChange: (value: string) => void
  onConnectTarget: (target: SshTarget) => void
  onConnectConfigHost: (host: SshConfigHostSummary) => void
  onConnectWsl: (distroName: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (totalSshCount === 0 && wsl2Distros.length === 0) {
    return null
  }
  return (
    <>
      {totalSshCount > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
              {t('pelago.workspaceHub.quickSshSection', '1-Click Connect · SSH & ~/.ssh/config')}
            </p>
            {totalSshCount > 5 ? (
              <Input
                value={hostFilter}
                onChange={(e) => onHostFilterChange(e.target.value)}
                placeholder={t(
                  'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerFilter',
                  'Filter hosts…'
                )}
                className="h-6 max-w-44"
              />
            ) : null}
          </div>
          <div className="scrollbar-sleek max-h-40 overflow-y-auto overflow-x-hidden rounded-md border border-input bg-background">
            {targets.map((target, idx) => {
              const status = sshStates.get(target.id)?.status ?? 'disconnected'
              return (
                <button
                  key={target.id}
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => onConnectTarget(target)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-50 ${
                    idx > 0 ? 'border-t border-border/70' : ''
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">
                      {target.label}
                    </span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">
                      {target.username
                        ? `${target.username}@${target.host}:${target.port}`
                        : `${target.host}:${target.port}`}
                    </span>
                  </span>
                  {busyKey === `ssh:${target.id}` ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                  ) : (
                    <Badge variant={status === 'connected' ? 'success' : 'outline'}>
                      {status === 'connected'
                        ? t('pelago.workspaceHub.sshConnectedBrowse', 'Browse')
                        : t('pelago.workspaceHub.sshConnectBrowse', 'Connect')}
                    </Badge>
                  )}
                </button>
              )
            })}
            {configHosts.map((host, idx) => (
              <button
                key={`cfg:${host.alias}`}
                type="button"
                disabled={busyKey !== null}
                onClick={() => onConnectConfigHost(host)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-50 ${
                  idx > 0 || targets.length > 0 ? 'border-t border-border/70' : ''
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{host.alias}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {host.username
                      ? `${host.username}@${host.hostname}:${host.port}`
                      : `${host.hostname}:${host.port}`}
                  </span>
                </span>
                {busyKey === `cfg:${host.alias}` ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                ) : (
                  <Badge variant="secondary">
                    {t('pelago.workspaceHub.sshConfigBadge', 'SSH Config')}
                  </Badge>
                )}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {wsl2Distros.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            {t('pelago.workspaceHub.wslDiscoveredSection', 'WSL 2 Distros (Auto-Discovered)')}
          </p>
          <div className="overflow-hidden rounded-md border border-input bg-background">
            {wsl2Distros.map((distro, idx) => (
              <button
                key={distro.name}
                type="button"
                disabled={busyKey !== null}
                onClick={() => onConnectWsl(distro.name)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-50 ${
                  idx > 0 ? 'border-t border-border/70' : ''
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{distro.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {wslDistroStateLabel(distro, t)}
                  </span>
                </span>
                {busyKey === `wsl:${distro.name}` ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                ) : (
                  <Badge variant="outline">
                    {t('pelago.workspaceHub.wslConnectBrowse', 'Open WSL 2')}
                  </Badge>
                )}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  )
}

export function RemoteQuickActionRows({
  wslHostsAcceptNewWork,
  cloudCompatEnabled,
  onSelectMode,
  onOpenCloudVm
}: {
  wslHostsAcceptNewWork: boolean
  cloudCompatEnabled: boolean
  onSelectMode: (mode: 'ssh' | 'server' | 'wsl') => void
  onOpenCloudVm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rows = [
    {
      id: 'ssh' as const,
      icon: TerminalSquare,
      title: t('pelago.workspaceHub.addSshTitle', 'Add SSH host'),
      description: t(
        'pelago.workspaceHub.addSshDesc',
        'Connect to a remote server or dev box via ~/.ssh/config or SSH credentials.'
      )
    },
    {
      id: 'server' as const,
      icon: Link2,
      title: t('pelago.workspaceHub.addServerTitle', 'Connect remote Pelago server'),
      description: t(
        'pelago.workspaceHub.addServerDesc',
        'Pair with Pelago running on another machine using an access link (no SSH required).'
      )
    },
    ...(wslHostsAcceptNewWork
      ? [
          {
            id: 'wsl' as const,
            icon: Server,
            title: t('pelago.workspaceHub.addWslTitle', 'Add WSL 2 distro'),
            description: t(
              'pelago.workspaceHub.addWslDesc',
              'Run a Pelago runtime inside a local Windows Subsystem for Linux distro.'
            )
          }
        ]
      : [])
  ]
  return (
    <div className="overflow-hidden rounded-md border border-input bg-background">
      {rows.map((row, index) => {
        const Icon = row.icon
        return (
          <button
            key={row.id}
            type="button"
            onClick={() => onSelectMode(row.id)}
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
          onClick={onOpenCloudVm}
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
  )
}
