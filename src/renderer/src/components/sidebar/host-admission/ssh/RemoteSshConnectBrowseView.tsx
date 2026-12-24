import { useState } from 'react'
import { FolderOpen, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { RemoteFileBrowser } from '../../host-path-browser/RemoteFileBrowser'
import { SshHostNodeMirrorAction } from '../../../ssh-host-recovery/SshHostNodeMirrorAction'
import { OpenPlainSshTerminalButton } from '../../../plain-ssh-terminal/OpenPlainSshTerminalButton'
import { openProjectDefaultCheckout } from '../../project-admission/completion/project-added-default-checkout'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { NestedRepoScanResult } from '../../../../../../shared/project/groups/project-group-types'
import {
  openRemoteDirectoryInWorkspace,
  type SshConnectBrowseOutcome
} from './add-remote-host-ssh-actions'
import { openPlainSshDirectoryInWorkspace } from './plain-ssh-directory-open'
import { runWithFinally } from '@/lib/run-with-finally'

export type RemoteBrowsePhase =
  | { kind: 'connecting'; label: string }
  | { kind: 'browse'; label: string; environmentId: string }
  | {
      kind: 'fallback'
      label: string
      targetId: string
      outcome: Exclude<SshConnectBrowseOutcome, { kind: 'managed' }>
    }

export function RemoteSshConnectBrowseView({
  phase,
  onRetry,
  onCancel,
  onWorkspaceOpened
}: {
  phase: RemoteBrowsePhase
  onRetry?: () => void
  onCancel: () => void
  onWorkspaceOpened: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [multiRepo, setMultiRepo] = useState<{
    path: string
    envId: string
    scan: NestedRepoScanResult
  } | null>(null)
  const [opening, setOpening] = useState(false)
  const [plainBrowseTargetId, setPlainBrowseTargetId] = useState<string | null>(null)
  const [startingPlain, setStartingPlain] = useState(false)

  const handleSelectPath = (pickedPath: string) => {
    if (phase.kind !== 'browse') {
      return
    }
    setOpening(true)
    void runWithFinally(
      async () => {
        const res = await openRemoteDirectoryInWorkspace({
          path: pickedPath,
          runtimeEnvironmentId: phase.environmentId,
          onMultiRepo: (scan) =>
            setMultiRepo({ path: pickedPath, envId: phase.environmentId, scan })
        })
        if (res === 'opened') {
          onWorkspaceOpened()
        }
      },
      () => setOpening(false)
    )
  }

  const handleMultiRepo = (choice: 'folder' | 'import') => {
    if (!multiRepo) {
      return
    }
    setOpening(true)
    void runWithFinally(
      async () => {
        const store = useAppStore.getState()
        if (choice === 'folder') {
          if (
            await store.addNonGitFolder(multiRepo.path, { runtimeEnvironmentId: multiRepo.envId })
          ) {
            onWorkspaceOpened()
          }
          return
        }
        const groupName = multiRepo.path.split(/[\\/]/).findLast(Boolean) ?? multiRepo.path
        const imported = await store.importNestedRepos({
          parentPath: multiRepo.path,
          groupName,
          projectPaths: multiRepo.scan.repos.map((r) => r.path),
          runtimeEnvironmentId: multiRepo.envId,
          mode: 'separate'
        })
        const firstId = imported?.projects.find((p) => p.projectId)?.projectId
        if (firstId) {
          const executionHostId = toRuntimeExecutionHostId(multiRepo.envId)
          await store.fetchWorktrees(firstId, { requireAuthoritative: true, executionHostId })
          await openProjectDefaultCheckout({
            repoId: firstId,
            source: 'runtime_server_path',
            executionHostId
          })
          onWorkspaceOpened()
        }
      },
      () => setOpening(false)
    )
  }

  if (phase.kind === 'connecting') {
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <Loader2 className="size-6 animate-spin text-primary" />
        <p className="text-sm font-medium">
          {t('pelago.workspaceHub.connectingSshTitle', 'Connecting to {{host}}…', {
            host: phase.label
          })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'pelago.workspaceHub.connectingSshDesc',
            'Setting up Pelago remote helper so you can browse and open remote folders.'
          )}
        </p>
      </div>
    )
  }

  const startPlainSshBrowse = (targetId: string) => {
    setStartingPlain(true)
    void runWithFinally(
      async () => {
        try {
          const state = await window.api.ssh.connect({ targetId, plainFallback: true })
          if (state) {
            useAppStore.getState().setSshConnectionState(targetId, state)
          }
          setPlainBrowseTargetId(targetId)
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error))
        }
      },
      () => setStartingPlain(false)
    )
  }

  const handleSelectPlainPath = (pickedPath: string) => {
    if (phase.kind !== 'fallback') {
      return
    }
    setOpening(true)
    void runWithFinally(
      async () => {
        if (
          await openPlainSshDirectoryInWorkspace({
            targetId: phase.targetId,
            targetLabel: phase.label,
            path: pickedPath
          })
        ) {
          onWorkspaceOpened()
        }
      },
      () => setOpening(false)
    )
  }

  if (phase.kind === 'fallback') {
    if (plainBrowseTargetId === phase.targetId) {
      return (
        <>
          <DialogHeader>
            <DialogTitle>
              {t('pelago.workspaceHub.browsePlainSshTitle', 'Plain SSH Browse · {{host}}', {
                host: phase.label
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'pelago.workspaceHub.browsePlainSshNotice',
                'Degraded Plain SSH mode (no Pelago runtime): browse over SFTP to open a folder for AI Agent edits and plain SSH terminal.'
              )}
            </DialogDescription>
          </DialogHeader>
          <RemoteFileBrowser
            targetId={phase.targetId}
            initialPath="~"
            onSelect={handleSelectPlainPath}
            onCancel={() => setPlainBrowseTargetId(null)}
          />
        </>
      )
    }
    return (
      <div className="space-y-3">
        <DialogHeader>
          <DialogTitle>
            {t('pelago.workspaceHub.sshFallbackTitle', 'Remote setup unavailable on {{host}}', {
              host: phase.label
            })}
          </DialogTitle>
          <DialogDescription>
            {phase.outcome.message ??
              t(
                'pelago.workspaceHub.sshFallbackDesc',
                'Pelago could not start its remote server on this host. You can still browse folders in Plain SSH mode, configure a Node mirror, open a plain SSH terminal, or retry.'
              )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          {phase.outcome.canPlainSshBrowse ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={startingPlain || opening}
              onClick={() => startPlainSshBrowse(phase.targetId)}
            >
              {startingPlain ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <FolderOpen className="size-3.5" />
              )}
              {t('pelago.workspaceHub.openPlainSshBrowse', 'Browse & open via Plain SSH')}
            </Button>
          ) : null}
          <SshHostNodeMirrorAction
            targetId={phase.targetId}
            status={phase.outcome.state?.managedServer}
          />
          <OpenPlainSshTerminalButton
            targetId={phase.targetId}
            targetLabel={phase.label}
            status={phase.outcome.state?.managedServer}
          />
        </div>
        <DialogFooter className="sm:justify-end">
          <Button variant="outline" onClick={onCancel}>
            {t('auto.components.sidebar.AddRemoteHostDialog.cancel', 'Cancel')}
          </Button>
          {onRetry ? (
            <Button onClick={onRetry}>
              <RefreshCw className="size-3.5" />
              {t('pelago.workspaceHub.retryConnect', 'Retry connection')}
            </Button>
          ) : null}
        </DialogFooter>
      </div>
    )
  }

  if (multiRepo) {
    return (
      <div className="space-y-3">
        <DialogHeader>
          <DialogTitle>
            {t('pelago.workspaceHub.multiRepoTitle', 'Multiple repositories found')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.workspaceHub.multiRepoDesc',
              '{{count}} Git repositories were found inside {{path}}.',
              { count: multiRepo.scan.repos.length, path: multiRepo.path }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="sm:justify-end">
          <Button variant="outline" disabled={opening} onClick={() => handleMultiRepo('folder')}>
            {t('pelago.workspaceHub.openWholeFolder', 'Open whole folder')}
          </Button>
          <Button disabled={opening} onClick={() => handleMultiRepo('import')}>
            {t('pelago.workspaceHub.importAllRepos', 'Import all ({{count}})', {
              count: multiRepo.scan.repos.length
            })}
          </Button>
        </DialogFooter>
      </div>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t('pelago.workspaceHub.browseRemoteTitle', 'Select folder on {{host}}', {
            host: phase.label
          })}
        </DialogTitle>
        <DialogDescription>
          {t(
            'pelago.workspaceHub.browseRemoteDesc',
            'Pick a Git repository or folder to open directly in Pelago.'
          )}
        </DialogDescription>
      </DialogHeader>
      <RemoteFileBrowser
        runtimeEnvironmentId={phase.environmentId}
        initialPath="~"
        onSelect={handleSelectPath}
        onCancel={onCancel}
      />
    </>
  )
}
