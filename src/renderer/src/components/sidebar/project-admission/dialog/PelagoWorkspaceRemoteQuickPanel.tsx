// Unified Cursor-style Remote / Online workspace actions shown inside the Workspace Hub dialog.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Server } from 'lucide-react'
import { toast } from 'sonner'
import { runWithFinally } from '@/lib/run-with-finally'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import {
  AddRemoteHostDialog,
  type AddRemoteHostMode
} from '../../host-admission/ssh/AddRemoteHostDialog'
import {
  RemoteSshConnectBrowseView,
  type RemoteBrowsePhase
} from '../../host-admission/ssh/RemoteSshConnectBrowseView'
import {
  RemoteQuickActionRows,
  RemoteQuickConnectHostLists
} from '../../host-admission/ssh/RemoteQuickConnectHostLists'
import {
  connectSshTargetAndResolveEnvironment,
  loadSshConfigHostsForPicker,
  prefillFormFromSshConfigHost,
  saveNewSshHostFromForm
} from '../../host-admission/ssh/add-remote-host-ssh-actions'
import {
  openWslHostsExperimentalSetting,
  useWslHostsAcceptNewWork,
  useWslHostsPaused,
  wslHostsAvailable
} from '../../../../runtime/hosts/wsl/use-wsl-hosts-enabled'
import { getWslHostsPausedShortLabel } from '../../host-admission/wsl/wsl-host-row-status'
import { useWslDistroList } from '../../host-admission/wsl/use-wsl-distro-list'
import { canAddWslDistro } from '../../host-admission/wsl/wsl-host-distro-model'
import { addWslHostDistro } from '../../host-admission/wsl/add-wsl-host-distro'
import { wslHostAddRefusalMessage } from '../../host-admission/wsl/wsl-host-failure-text'
import { isWslHostRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  SshConfigHostSummary,
  SshConnectionState,
  SshTarget
} from '../../../../../../shared/remote-runtime/ssh/ssh-types'

const EMPTY_SSH_STATES = new Map<string, SshConnectionState>()
const EMPTY_RUNTIME_ENVS: never[] = []

function findWslEnvId(
  envs: ReturnType<typeof useAppStore.getState>['runtimeEnvironments'],
  distro: string
): string | undefined {
  const lower = distro.toLowerCase()
  return envs.find(
    (e) =>
      isWslHostRuntimeEnvironment(e) &&
      e.orcadDeployment?.kind === 'wsl' &&
      e.orcadDeployment.distro.toLowerCase() === lower
  )?.id
}

export function PelagoWorkspaceRemoteQuickPanel({
  hostSelector,
  hasRemoteHosts = false,
  onOpenHostBrowse,
  browseHostKind = 'local',
  offersServerSshHosts = false,
  actionsDisabled = false,
  onCloseParent
}: {
  hostSelector?: ReactNode
  hasRemoteHosts?: boolean
  onOpenHostBrowse?: () => void
  browseHostKind?: 'local' | 'runtime'
  offersServerSshHosts?: boolean
  actionsDisabled?: boolean
  onCloseParent?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [addRemoteHostMode, setAddRemoteHostMode] = useState<AddRemoteHostMode | null>(null)
  const [configHosts, setConfigHosts] = useState<SshConfigHostSummary[]>([])
  const [sshTargets, setSshTargets] = useState<SshTarget[]>([])
  const [hostFilter, setHostFilter] = useState('')
  const [browsePhase, setBrowsePhase] = useState<RemoteBrowsePhase | null>(null)
  const [retryTarget, setRetryTarget] = useState<SshTarget | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const sshStates = useAppStore((s) => s.sshConnectionStates) ?? EMPTY_SSH_STATES
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments) ?? EMPTY_RUNTIME_ENVS
  const setSshTargetsMetadata = useAppStore((s) => s.setSshTargetsMetadata)
  const recordSshRepoReadoptions = useAppStore((s) => s.recordSshRepoReadoptions)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  const wslHostsAcceptNewWork = useWslHostsAcceptNewWork()
  const wslHostsPaused = useWslHostsPaused()
  const wslList = useWslDistroList(wslHostsAcceptNewWork && wslHostsAvailable())
  const refreshSshHosts = useCallback(() => {
    const ssh = typeof window !== 'undefined' ? window.api?.ssh : undefined
    if (!ssh) {
      return () => {}
    }
    let cancelled = false
    void ssh.listTargets?.().then(
      (targets) => {
        if (!cancelled && Array.isArray(targets)) {
          setSshTargets(targets)
        }
      },
      () => {}
    )
    if (typeof ssh.listConfigHosts === 'function') {
      void loadSshConfigHostsForPicker(ssh, { refresh: true }).then((res) => {
        if (!cancelled && res.ok) {
          setConfigHosts(res.result.hosts)
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [])
  useEffect(
    () => (addRemoteHostMode === null ? refreshSshHosts() : undefined),
    [addRemoteHostMode, refreshSshHosts]
  )
  const wsl2Distros = useMemo(
    () => (wslHostsAcceptNewWork ? wslList.distros.filter(canAddWslDistro) : []),
    [wslHostsAcceptNewWork, wslList.distros]
  )
  const newConfigHosts = useMemo(
    () => configHosts.filter((h) => !h.alreadyInOrca && !h.previouslyRemoved),
    [configHosts]
  )
  const query = hostFilter.trim().toLowerCase()
  const filteredTargets = useMemo(
    () =>
      query
        ? sshTargets.filter((item) =>
            `${item.label} ${item.host} ${item.username}`.toLowerCase().includes(query)
          )
        : sshTargets,
    [sshTargets, query]
  )
  const filteredConfigHosts = useMemo(
    () =>
      query
        ? newConfigHosts.filter((h) =>
            `${h.alias} ${h.hostname} ${h.username}`.toLowerCase().includes(query)
          )
        : newConfigHosts,
    [newConfigHosts, query]
  )

  const connectTarget = async (target: SshTarget) => {
    setBusyKey(`ssh:${target.id}`)
    setRetryTarget(target)
    setBrowsePhase({ kind: 'connecting', label: target.label })
    await runWithFinally(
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

  const connectConfigHost = async (host: SshConfigHostSummary) => {
    setBusyKey(`cfg:${host.alias}`)
    await runWithFinally(
      async () => {
        try {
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
          let saved: SshTarget | null = null
          const res = await saveNewSshHostFromForm({
            form: resolved.form,
            ssh: window.api.ssh,
            recordSshRepoReadoptions,
            setSshTargetsMetadata,
            recordFeatureInteraction,
            onSavedTarget: (target) => {
              saved = target
            }
          })
          if (res === 'saved' && saved) {
            refreshSshHosts()
            await connectTarget(saved)
          }
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error))
        }
      },
      () => setBusyKey(null)
    )
  }

  const connectWsl = async (distroName: string) => {
    setBusyKey(`wsl:${distroName}`)
    setRetryTarget(null)
    setBrowsePhase({ kind: 'connecting', label: distroName })
    await runWithFinally(
      async () => {
        try {
          let envId = findWslEnvId(runtimeEnvironments, distroName)
          if (envId) {
            await window.api.runtimeEnvironments.connect({ selector: envId })
          } else {
            const res = await addWslHostDistro({ distro: distroName, startIfStopped: true })
            if (!res.ok) {
              toast.error(wslHostAddRefusalMessage(res))
              setBrowsePhase(null)
              return
            }
            envId = findWslEnvId(useAppStore.getState().runtimeEnvironments, distroName)
          }
          setBrowsePhase(envId ? { kind: 'browse', label: distroName, environmentId: envId } : null)
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error))
          setBrowsePhase(null)
        }
      },
      () => setBusyKey(null)
    )
  }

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

      <RemoteQuickConnectHostLists
        targets={filteredTargets}
        configHosts={filteredConfigHosts}
        totalSshCount={sshTargets.length + newConfigHosts.length}
        hostFilter={hostFilter}
        sshStates={sshStates}
        wsl2Distros={wsl2Distros}
        busyKey={busyKey}
        onHostFilterChange={setHostFilter}
        onConnectTarget={(target) => void connectTarget(target)}
        onConnectConfigHost={(host) => void connectConfigHost(host)}
        onConnectWsl={(distroName) => void connectWsl(distroName)}
      />

      {offersServerSshHosts ? (
        <div
          data-server-ssh-guidance=""
          role="note"
          className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs"
        >
          <p className="font-medium text-foreground">
            {t(
              'auto.components.sidebar.add.repo.local.start.actions.serverSshTitle',
              "Project on this server's SSH host"
            )}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {t(
              'auto.components.sidebar.add.repo.local.start.actions.serverSshAddOnThisComputer',
              'Not available from a server. Add the SSH host on this computer to open its projects.'
            )}
          </p>
        </div>
      ) : null}

      <RemoteQuickActionRows
        wslHostsAcceptNewWork={wslHostsAcceptNewWork}
        cloudCompatEnabled={cloudCompatEnabled}
        onSelectMode={(mode) => setAddRemoteHostMode(mode)}
        onOpenCloudVm={() => {
          onCloseParent?.()
          openSettingsTarget({ pane: 'experimental', repoId: null, sectionId: 'ephemeral-vms' })
        }}
      />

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

      <AddRemoteHostDialog
        mode={addRemoteHostMode}
        onOpenChange={setAddRemoteHostMode}
        onWorkspaceOpened={onCloseParent}
        onSshTargetSaved={refreshSshHosts}
      />

      <Dialog open={browsePhase !== null} onOpenChange={(next) => !next && setBrowsePhase(null)}>
        <DialogContent className="sm:max-w-xl">
          <div className="scrollbar-sleek max-h-[min(85vh,520px)] overflow-y-auto">
            {browsePhase ? (
              <RemoteSshConnectBrowseView
                phase={browsePhase}
                onRetry={retryTarget ? () => void connectTarget(retryTarget) : undefined}
                onCancel={() => setBrowsePhase(null)}
                onWorkspaceOpened={() => {
                  setBrowsePhase(null)
                  onCloseParent?.()
                }}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
