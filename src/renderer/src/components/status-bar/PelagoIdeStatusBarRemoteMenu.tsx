// Remote Environment Badge & quick-connect popover (Local, WSL 2, ~/.ssh/config, Saved SSH & Servers) for PelagoIdeStatusBar.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, FolderOpen, Laptop, Server, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { openLocalFolderWithOneStepPicker } from '@/pelago-shell/PelagoIdeWelcomeHub'
import { HostListOverflowNote } from '@/components/host-picker/HostListOverflowNote'
import { HostListSearchField } from '@/components/host-picker/HostListSearchField'
import { useBoundedHostRows } from '@/components/host-picker/use-bounded-host-rows'
import {
  connectSshTargetAndResolveEnvironment,
  loadSshConfigHostsForPicker,
  prefillFormFromSshConfigHost,
  saveNewSshHostFromForm
} from '@/components/sidebar/host-admission/ssh/add-remote-host-ssh-actions'
import {
  RemoteSshConnectBrowseView,
  type RemoteBrowsePhase
} from '@/components/sidebar/host-admission/ssh/RemoteSshConnectBrowseView'
import { addWslHostDistro } from '@/components/sidebar/host-admission/wsl/add-wsl-host-distro'
import { useWslDistroList } from '@/components/sidebar/host-admission/wsl/use-wsl-distro-list'
import {
  canAddWslDistro,
  wslDistroStateLabel
} from '@/components/sidebar/host-admission/wsl/wsl-host-distro-model'
import { wslHostAddRefusalMessage } from '@/components/sidebar/host-admission/wsl/wsl-host-failure-text'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  useWslHostsAcceptNewWork,
  wslHostsAvailable
} from '@/runtime/hosts/wsl/use-wsl-hosts-enabled'
import { useAppStore } from '@/store/index'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  isListedRemoteServer,
  isWslHostRuntimeEnvironment
} from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshConfigHostSummary, SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'

type RemoteHostEntry =
  | { id: string; label: string; kind: 'target'; target: SshTarget }
  | { id: string; label: string; kind: 'config'; host: SshConfigHostSummary }

export function PelagoIdeStatusBarRemoteMenu({
  busyKey,
  setBusyKey,
  onOpenServersSettings
}: {
  busyKey: string | null
  setBusyKey: (next: string | null) => void
  onOpenServersSettings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)

  const [menuOpen, setMenuOpen] = useState(false)
  const [sshTargets, setSshTargets] = useState<SshTarget[]>([])
  const [configHosts, setConfigHosts] = useState<SshConfigHostSummary[]>([])
  const [browsePhase, setBrowsePhase] = useState<RemoteBrowsePhase | null>(null)
  const [retryTarget, setRetryTarget] = useState<SshTarget | null>(null)

  const wslAcceptNewWork = useWslHostsAcceptNewWork()
  const wslList = useWslDistroList(menuOpen && wslAcceptNewWork && wslHostsAvailable())
  const wslDistros = useMemo(
    () => (wslAcceptNewWork ? wslList.distros.filter(canAddWslDistro) : []),
    [wslAcceptNewWork, wslList.distros]
  )

  const refreshRemoteCatalog = useCallback(() => {
    const ssh = window.api?.ssh
    if (!ssh) {
      return
    }
    void ssh.listTargets?.().then(
      (items) => {
        if (Array.isArray(items)) {
          setSshTargets(items)
        }
      },
      () => {}
    )
    if (typeof ssh.listConfigHosts === 'function') {
      void loadSshConfigHostsForPicker(ssh, { refresh: true }).then((res) => {
        if (res.ok) {
          setConfigHosts(res.result.hosts)
        }
      })
    }
  }, [])

  useEffect(() => {
    if (menuOpen) {
      refreshRemoteCatalog()
    }
  }, [menuOpen, refreshRemoteCatalog])

  const hostEntries = useMemo(() => {
    const out: RemoteHostEntry[] = []
    for (const target of sshTargets) {
      out.push({ id: `target:${target.id}`, label: target.label, kind: 'target', target })
    }
    for (const host of configHosts) {
      if (!host.alreadyInOrca && !host.previouslyRemoved) {
        out.push({ id: `cfg:${host.alias}`, label: host.alias, kind: 'config', host })
      }
    }
    return out
  }, [configHosts, sshTargets])
  const boundedRemoteRows = useBoundedHostRows(hostEntries)
  const listedServers = useMemo(
    () => runtimeEnvironments.filter(isListedRemoteServer),
    [runtimeEnvironments]
  )

  const remoteBadge = useMemo(() => {
    const parsed = parseExecutionHostId(activeHostId)
    if (!parsed || parsed.kind === 'local') {
      return { kind: 'local' as const, label: t('pelago.ide.statusBar.localBadge', 'Local') }
    }
    if (parsed.kind === 'ssh') {
      const name = sshTargetLabels.get(parsed.targetId) ?? parsed.targetId
      return {
        kind: 'ssh' as const,
        label: t('pelago.ide.statusBar.sshBadge', 'SSH: {{name}}', { name })
      }
    }
    const env = runtimeEnvironments.find((e) => e.id === parsed.environmentId)
    if (env && isWslHostRuntimeEnvironment(env)) {
      const distro = env.orcadDeployment?.kind === 'wsl' ? env.orcadDeployment.distro : env.name
      return {
        kind: 'wsl' as const,
        label: t('pelago.ide.statusBar.wslBadge', 'WSL: {{name}}', { name: distro })
      }
    }
    return {
      kind: 'server' as const,
      label: `${t('pelago.ide.statusBar.serverPrefix', 'Server')}: ${env?.name ?? parsed.environmentId}`
    }
  }, [activeHostId, runtimeEnvironments, sshTargetLabels, t])

  const connectTarget = (target: SshTarget): void => {
    setMenuOpen(false)
    setBusyKey(`ssh:${target.id}`)
    setRetryTarget(target)
    setBrowsePhase({ kind: 'connecting', label: target.label })
    void runWithFinally(
      async () => {
        const outcome = await connectSshTargetAndResolveEnvironment(target.id)
        setBrowsePhase(
          outcome.kind === 'managed'
            ? { kind: 'browse', label: target.label, environmentId: outcome.environmentId }
            : { kind: 'fallback', label: target.label, targetId: target.id, outcome }
        )
      },
      () => setBusyKey(null)
    )
  }

  const connectConfigHost = (host: SshConfigHostSummary): void => {
    setMenuOpen(false)
    setBusyKey(`cfg:${host.alias}`)
    void runWithFinally(
      async () => {
        const resolved = await prefillFormFromSshConfigHost(host, window.api.ssh)
        if (!resolved) {
          toast.error(
            t(
              'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerResolveFailed',
              'Failed to resolve that SSH config host.'
            )
          )
          return
        }
        const s = useAppStore.getState()
        let saved: SshTarget | null = null
        const res = await saveNewSshHostFromForm({
          form: resolved.form,
          ssh: window.api.ssh,
          recordSshRepoReadoptions: s.recordSshRepoReadoptions,
          setSshTargetsMetadata: s.setSshTargetsMetadata,
          recordFeatureInteraction: s.recordFeatureInteraction,
          onSavedTarget: (target) => {
            saved = target
          }
        })
        if (res === 'saved' && saved) {
          connectTarget(saved)
        }
      },
      () => setBusyKey(null)
    )
  }

  const connectWsl = (distroName: string): void => {
    setMenuOpen(false)
    setBusyKey(`wsl:${distroName}`)
    setRetryTarget(null)
    setBrowsePhase({ kind: 'connecting', label: distroName })
    void runWithFinally(
      async () => {
        const lower = distroName.toLowerCase()
        let envId = runtimeEnvironments.find(
          (e) =>
            isWslHostRuntimeEnvironment(e) &&
            e.orcadDeployment?.kind === 'wsl' &&
            e.orcadDeployment.distro.toLowerCase() === lower
        )?.id
        if (envId) {
          await window.api.runtimeEnvironments.connect({ selector: envId })
        } else {
          const res = await addWslHostDistro({ distro: distroName, startIfStopped: true })
          if (!res.ok) {
            toast.error(wslHostAddRefusalMessage(res))
            setBrowsePhase(null)
            return
          }
          envId = useAppStore.getState().runtimeEnvironments.find(
            (e) =>
              isWslHostRuntimeEnvironment(e) &&
              e.orcadDeployment?.kind === 'wsl' &&
              e.orcadDeployment.distro.toLowerCase() === lower
          )?.id
        }
        setBrowsePhase(envId ? { kind: 'browse', label: distroName, environmentId: envId } : null)
      },
      () => setBusyKey(null)
    )
  }

  const RemoteIcon =
    remoteBadge.kind === 'wsl' ? Terminal : remoteBadge.kind === 'local' ? Laptop : Server

  return (
    <>
      <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-pelago-ide-remote-badge=""
            aria-label={t('pelago.ide.statusBar.remoteEnvAria', 'Remote environment: {{label}}', {
              label: remoteBadge.label
            })}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 bg-primary/90 px-2.5 text-3xs font-medium text-primary-foreground transition-colors hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RemoteIcon className="size-3 shrink-0" aria-hidden />
            <span className="max-w-36 truncate">{remoteBadge.label}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-72">
          <DropdownMenuLabel>
            {t('pelago.ide.statusBar.remoteMenuTitle', 'Switch or connect environment')}
          </DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void openLocalFolderWithOneStepPicker()}>
            <FolderOpen className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t('pelago.ide.statusBar.openLocalMenu', 'Local · Open local folder…')}
            </span>
            {remoteBadge.kind === 'local' ? <Check className="size-3.5 text-primary" aria-hidden /> : null}
          </DropdownMenuItem>
          {wslDistros.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>
                {t('pelago.workspaceHub.wslDiscoveredSection', 'WSL 2 Distros (Auto-Discovered)')}
              </DropdownMenuLabel>
              {wslDistros.map((d) => (
                <DropdownMenuItem
                  key={d.name}
                  disabled={busyKey !== null}
                  onSelect={() => connectWsl(d.name)}
                >
                  <Terminal className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {t('pelago.ide.statusBar.wslBadge', 'WSL: {{name}}', { name: d.name })}
                  </span>
                  <span className="text-3xs text-muted-foreground">{wslDistroStateLabel(d, t)}</span>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
          {hostEntries.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>
                {t('pelago.workspaceHub.quickSshSection', '1-Click Connect · SSH & ~/.ssh/config')}
              </DropdownMenuLabel>
              {boundedRemoteRows.searchable ? (
                <HostListSearchField
                  inMenu
                  value={boundedRemoteRows.query}
                  onChange={boundedRemoteRows.setQuery}
                />
              ) : null}
              {boundedRemoteRows.shown.map((entry) => (
                <DropdownMenuItem
                  key={entry.id}
                  disabled={busyKey !== null}
                  onSelect={() =>
                    entry.kind === 'target'
                      ? connectTarget(entry.target)
                      : connectConfigHost(entry.host)
                  }
                >
                  <Server className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  <span className="text-3xs text-muted-foreground">
                    {entry.kind === 'config'
                      ? t('pelago.ide.statusBar.sshConfigTag', 'SSH Config')
                      : t('pelago.ide.statusBar.sshTag', 'SSH')}
                  </span>
                </DropdownMenuItem>
              ))}
              {boundedRemoteRows.hiddenCount > 0 ? (
                <HostListOverflowNote hiddenCount={boundedRemoteRows.hiddenCount} />
              ) : null}
            </>
          ) : null}
          {listedServers.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>
                {t('ztc.rail.devicesMenu.remoteServers', 'Remote Servers')}
              </DropdownMenuLabel>
              {listedServers.map((env) => (
                <DropdownMenuItem
                  key={env.id}
                  onSelect={() => {
                    setMenuOpen(false)
                    setBrowsePhase({ kind: 'browse', label: env.name, environmentId: env.id })
                  }}
                >
                  <Server className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{env.name}</span>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onOpenServersSettings}>
            <Server className="size-3.5 shrink-0" aria-hidden />
            <span>
              {t('auto.components.status.bar.SshStatusSegment.3ad70e0365', 'Manage Remote Hosts…')}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={browsePhase !== null} onOpenChange={(next) => !next && setBrowsePhase(null)}>
        <DialogContent className="sm:max-w-xl">
          <div className="scrollbar-sleek max-h-[min(85vh,520px)] overflow-y-auto">
            {browsePhase ? (
              <RemoteSshConnectBrowseView
                phase={browsePhase}
                onRetry={retryTarget ? () => connectTarget(retryTarget) : undefined}
                onCancel={() => setBrowsePhase(null)}
                onWorkspaceOpened={() => setBrowsePhase(null)}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
