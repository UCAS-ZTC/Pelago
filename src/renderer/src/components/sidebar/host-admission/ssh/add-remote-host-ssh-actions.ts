import { toast } from 'sonner'
import { translate as t } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { sshTargetConnectFailureText } from '@/ssh/ssh-host-server-status-copy'
export { openRemoteDirectoryInWorkspace } from './plain-ssh-directory-open'
import {
  getDefaultSshTargetLabel,
  getEditingTargetFromSshConfigHost,
  getSshTargetDraftConnectionFields,
  hasAdvancedConnectionValues,
  type EditingTarget
} from '../../../ssh-host-form/ssh-target-draft'
import type {
  SshConfigHostSummary,
  SshConfigHostListArgs,
  SshConfigHostListResult,
  SshConfigHostResolution,
  SshConnectionState,
  SshRepoReadoption,
  SshTarget,
  SshTargetCreateInput
} from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import { isDuplicateSshTarget, type SshTargetIdentity } from './ssh-target-duplicate'
import { normalizeSshConfigHostListResult } from './ssh-config-host-list-normalize'

const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback

/** `ssh` is this client's own API or a paired server's (whose hosts never touch local metadata). */
export async function saveNewSshHostFromForm<T extends SshTargetIdentity>(args: {
  form: EditingTarget
  ssh: {
    listTargets: () => Promise<T[]>
    addTarget: (a: {
      target: SshTargetCreateInput
    }) => Promise<{ target?: T; repoReadoptions: SshRepoReadoption[] }>
  }
  recordSshRepoReadoptions: (readoptions: readonly SshRepoReadoption[]) => void
  setSshTargetsMetadata: (targets: T[]) => void
  recordFeatureInteraction: (feature: 'ssh') => void
  onSavedTarget?: (target: T) => void
}): Promise<'saved' | 'validation-failed' | 'failed'> {
  const { form, ssh } = args
  const { host, configHost, username, port } = getSshTargetDraftConnectionFields(form)
  if (!host) {
    toast.error(
      t(
        'auto.components.sidebar.AddRemoteHostDialog.sshHostRequired',
        'Host or SSH config alias is required.'
      )
    )
    return 'validation-failed'
  }
  if (Number.isNaN(port) || port < 1 || port > 65535) {
    toast.error(
      t(
        'auto.components.sidebar.AddRemoteHostDialog.sshPortInvalid',
        'Port must be between 1 and 65535.'
      )
    )
    return 'validation-failed'
  }
  const target: SshTargetCreateInput = {
    label: form.label.trim() || getDefaultSshTargetLabel({ host, configHost, username, port }),
    configHost,
    host,
    port,
    username,
    ...(form.gssapiAuthentication ? { gssapiAuthentication: true } : {}),
    ...(form.identityFile.trim() ? { identityFile: form.identityFile.trim() } : {}),
    ...(form.proxyCommand.trim() ? { proxyCommand: form.proxyCommand.trim() } : {}),
    ...(form.jumpHost.trim() ? { jumpHost: form.jumpHost.trim() } : {}),
    ...(form.systemSshConnectionReuse ? {} : { systemSshConnectionReuse: false }),
    ...(form.systemSshProxyConnectionReuse ? { systemSshProxyConnectionReuse: true } : {}),
    allowRemoteCliControl: form.allowRemoteCliControl
  }
  try {
    if (isDuplicateSshTarget(await ssh.listTargets(), target)) {
      toast.error(
        t(
          'auto.components.sidebar.AddRemoteHostDialog.sshAlreadyExists',
          'That SSH host is already in Pelago.'
        )
      )
      return 'validation-failed'
    }
    const result = await ssh.addTarget({ target })
    args.recordSshRepoReadoptions(result.repoReadoptions)
    args.setSshTargetsMetadata(await ssh.listTargets())
    args.recordFeatureInteraction('ssh')
    if (result.target) {
      args.onSavedTarget?.(result.target)
    }
    toast.success(t('auto.components.sidebar.AddRemoteHostDialog.sshSaved', 'SSH host added.'))
    return 'saved'
  } catch (error) {
    toast.error(
      errorText(
        error,
        t('auto.components.sidebar.AddRemoteHostDialog.sshSaveFailed', 'Failed to add SSH host.')
      )
    )
    return 'failed'
  }
}

export async function prefillFormFromSshConfigHost(
  host: SshConfigHostSummary,
  ssh: { resolveConfigHost: (a: { alias: string }) => Promise<SshConfigHostResolution | null> }
): Promise<{ form: EditingTarget; preferAdvancedOpen: boolean } | null> {
  if (typeof ssh.resolveConfigHost !== 'function') {
    throw new Error(
      t(
        'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerRestartRequired',
        'Restart Pelago to finish applying the SSH config picker update.'
      )
    )
  }
  const resolved = await ssh.resolveConfigHost({ alias: host.alias })
  if (!resolved) {
    return null
  }
  const form = getEditingTargetFromSshConfigHost(resolved)
  return { form, preferAdvancedOpen: hasAdvancedConnectionValues(form) }
}

export async function addAllSshConfigHostsToOrca(args: {
  ssh: Pick<typeof window.api.ssh, 'listTargets' | 'importConfig'>
  recordSshRepoReadoptions: (readoptions: readonly SshRepoReadoption[]) => void
  setSshTargetsMetadata: (targets: SshTarget[]) => void
  recordFeatureInteraction: (feature: 'ssh') => void
}): Promise<{ kind: 'added'; count: number } | { kind: 'already-synced' } | { kind: 'failed' }> {
  try {
    const result = await args.ssh.importConfig()
    args.recordSshRepoReadoptions(result.repoReadoptions)
    args.setSshTargetsMetadata(await args.ssh.listTargets())
    args.recordFeatureInteraction('ssh')
    if (result.targets.length === 0) {
      toast(
        t(
          'auto.components.sidebar.AddRemoteHostDialog.sshImportAlreadySynced',
          '~/.ssh/config already in sync.'
        )
      )
      return { kind: 'already-synced' }
    }
    toast.success(
      t(
        'auto.components.sidebar.AddRemoteHostDialog.sshImportSynced',
        'Added {{count}} hosts to Pelago.',
        {
          count: result.targets.length,
          defaultValue_one: 'Added {{count}} host to Pelago.'
        }
      )
    )
    return { kind: 'added', count: result.targets.length }
  } catch (error) {
    toast.error(
      errorText(
        error,
        t(
          'auto.components.sidebar.AddRemoteHostDialog.sshImportFailed',
          'Failed to import SSH config.'
        )
      )
    )
    return { kind: 'failed' }
  }
}

export async function loadSshConfigHostsForPicker(
  ssh: Pick<typeof window.api.ssh, 'listConfigHosts'>,
  query?: SshConfigHostListArgs
): Promise<{ ok: true; result: SshConfigHostListResult } | { ok: false; error: string }> {
  try {
    const listed: unknown = await ssh.listConfigHosts(query)
    const result = normalizeSshConfigHostListResult(listed)
    if (!result) {
      throw new Error(
        t(
          'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerInvalidResponse',
          'Invalid SSH config host response'
        )
      )
    }
    return { ok: true, result }
  } catch (error) {
    return {
      ok: false,
      error: errorText(
        error,
        t(
          'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerLoadFailed',
          'Failed to read ~/.ssh/config.'
        )
      )
    }
  }
}

export type SshConnectBrowseOutcome =
  | { kind: 'managed'; environmentId: string; state: SshConnectionState }
  | { kind: 'unserved'; state: SshConnectionState; message: string; canPlainSshBrowse?: boolean }
  | { kind: 'failed'; message: string; state?: SshConnectionState; canPlainSshBrowse?: boolean }

async function probePlainSshAuth(targetId: string): Promise<boolean> {
  try {
    const res = await window.api.ssh.testConnection?.({ targetId })
    return res?.success === true
  } catch {
    return false
  }
}

export async function connectSshTargetAndResolveEnvironment(
  targetId: string
): Promise<SshConnectBrowseOutcome> {
  const prev = useAppStore.getState().sshConnectionStates.get(targetId)
  const setStatus = (status: SshConnectionState['status'], error: string | null) =>
    useAppStore.getState().setSshConnectionState(targetId, {
      targetId,
      reconnectAttempt: prev?.reconnectAttempt ?? 0,
      remotePlatform: prev?.remotePlatform,
      status,
      error
    })
  setStatus('connecting', null)
  const fallback = t(
    'auto.components.sidebar.useAddRepoHostSelection.connectionFailed',
    'SSH connection failed.'
  )
  try {
    const raw = (await window.api.ssh.connect({ targetId })) as
      | SshConnectionState
      | null
      | undefined
    const state =
      raw ?? ((await window.api.ssh.getState({ targetId })) as SshConnectionState | null)
    const store = useAppStore.getState()
    if (state) {
      store.setSshConnectionState(targetId, state)
    }
    if (state?.status !== 'connected') {
      const canPlainSshBrowse =
        state?.status === 'auth-failed' ? false : await probePlainSshAuth(targetId)
      return {
        kind: 'failed',
        message: sshTargetConnectFailureText(targetId, null, fallback),
        state: state ?? undefined,
        canPlainSshBrowse
      }
    }
    if (state.managedServer?.kind === 'managed') {
      const environmentId = state.managedServer.environmentId
      if (!store.runtimeEnvironments.some((e) => e.id === environmentId)) {
        store.setRuntimeEnvironments(await window.api.runtimeEnvironments.list())
      }
      return { kind: 'managed', environmentId, state }
    }
    const canPlainSshBrowse = await probePlainSshAuth(targetId)
    return {
      kind: 'unserved',
      state,
      message: sshTargetConnectFailureText(targetId, null, fallback),
      canPlainSshBrowse
    }
  } catch (error) {
    const store = useAppStore.getState()
    if (store.sshConnectionStates.get(targetId)?.status === 'connecting') {
      setStatus('error', extractIpcErrorMessage(error, fallback))
    }
    const state = store.sshConnectionStates.get(targetId)
    const canPlainSshBrowse =
      state?.status === 'auth-failed' ? false : await probePlainSshAuth(targetId)
    return {
      kind: 'failed',
      message: sshTargetConnectFailureText(targetId, error, fallback),
      state,
      canPlainSshBrowse
    }
  }
}
