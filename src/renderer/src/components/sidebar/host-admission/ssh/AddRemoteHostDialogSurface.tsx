import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { EMPTY_FORM, type EditingTarget } from '../../../ssh-host-form/ssh-target-draft'
import type {
  SshConfigHostSummary,
  SshTarget
} from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import { parseHostAccessLink } from '../../../../../../shared/remote-runtime/pairing/remote-pairing-address'
import { AddRemoteHostSshConfigPicker } from './AddRemoteHostSshConfigPicker'
import { AddRemoteHostSshFormPanel } from './AddRemoteHostSshFormPanel'
import { AddRemoteHostServerFormPanel } from './AddRemoteHostServerFormPanel'
import { AddWslHostDialogBody } from '../wsl/AddWslHostDialogBody'
import { RemoteSshConnectBrowseView, type RemoteBrowsePhase } from './RemoteSshConnectBrowseView'
import {
  addAllSshConfigHostsToOrca,
  connectSshTargetAndResolveEnvironment,
  loadSshConfigHostsForPicker,
  prefillFormFromSshConfigHost,
  saveNewSshHostFromForm
} from './add-remote-host-ssh-actions'
import { saveRemoteServerFromForm } from './plain-ssh-directory-open'
import { runWithFinally } from '@/lib/run-with-finally'

export type AddRemoteHostMode = 'ssh' | 'server' | 'wsl'

export type AddRemoteHostDialogProps = {
  mode: AddRemoteHostMode | null
  onOpenChange: (mode: AddRemoteHostMode | null) => void
  wslDistro?: string
  onWorkspaceOpened?: () => void
  onSshTargetSaved?: () => void
}

type SshDialogView = 'form' | 'config-picker' | 'remote-browse'

const EMPTY_PICKER = {
  hosts: [] as SshConfigHostSummary[],
  totalHostCount: 0,
  newHostCount: 0,
  hasMore: false,
  loading: false,
  error: null as string | null
}

export function AddRemoteHostDialog({
  mode,
  onOpenChange,
  wslDistro,
  onWorkspaceOpened,
  onSshTargetSaved
}: AddRemoteHostDialogProps): React.JSX.Element {
  const t = useTranslate()
  const open = mode !== null
  const [renderMode, setRenderMode] = useState<AddRemoteHostMode>(mode ?? 'ssh')
  if (mode !== null && mode !== renderMode) {
    setRenderMode(mode)
  }
  const [sshForm, setSshForm] = useState<EditingTarget>(EMPTY_FORM)
  const [sshView, setSshView] = useState<SshDialogView>('form')
  const [picker, setPicker] = useState(EMPTY_PICKER)
  const [resolvingAlias, setResolvingAlias] = useState<string | null>(null)
  const [isBulkImporting, setIsBulkImporting] = useState(false)
  const [preferAdvancedOpen, setPreferAdvancedOpen] = useState(false)
  const [configFilledAlias, setConfigFilledAlias] = useState<string | null>(null)
  const [activeTarget, setActiveTarget] = useState<SshTarget | null>(null)
  const [browsePhase, setBrowsePhase] = useState<RemoteBrowsePhase | null>(null)
  const [serverName, setServerName] = useState('')
  const [pairingCode, setPairingCode] = useState('')
  const [allowLoopback, setAllowLoopback] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const searchGen = useRef(0)
  const searchQuery = useRef('')
  const resolveGen = useRef(0)
  const parsedLink = useMemo(() => parseHostAccessLink(pairingCode), [pairingCode])
  const canSubmitServer =
    serverName.trim() !== '' &&
    parsedLink.ok &&
    (parsedLink.value.endpointKind !== 'loopback' || allowLoopback)
  const setSshTargetsMetadata = useAppStore((s) => s.setSshTargetsMetadata)
  const recordSshRepoReadoptions = useAppStore((s) => s.recordSshRepoReadoptions)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  const busy = isSaving || isBulkImporting || resolvingAlias !== null

  const reset = () => {
    setSshForm(EMPTY_FORM)
    setSshView('form')
    setPicker(EMPTY_PICKER)
    searchQuery.current = ''
    resolveGen.current += 1
    setResolvingAlias(null)
    setPreferAdvancedOpen(false)
    setConfigFilledAlias(null)
    setActiveTarget(null)
    setBrowsePhase(null)
    setIsBulkImporting(false)
    setServerName('')
    setPairingCode('')
    setAllowLoopback(false)
  }

  const closeAndReset = (notifyOpened = false) => {
    reset()
    onOpenChange(null)
    if (notifyOpened) {
      onWorkspaceOpened?.()
    }
  }

  const close = () => {
    if (!isSaving && !isBulkImporting) {
      closeAndReset()
    }
  }

  const startConnectAndBrowse = async (target: SshTarget) => {
    setActiveTarget(target)
    setBrowsePhase({ kind: 'connecting', label: target.label })
    setSshView('remote-browse')
    const outcome = await connectSshTargetAndResolveEnvironment(target.id)
    setBrowsePhase(
      outcome.kind === 'managed'
        ? { kind: 'browse', label: target.label, environmentId: outcome.environmentId }
        : { kind: 'fallback', label: target.label, targetId: target.id, outcome }
    )
  }

  const saveSshHost = async () => {
    setIsSaving(true)
    let savedTarget: SshTarget | null = null
    await runWithFinally(
      async () => {
        const outcome = await saveNewSshHostFromForm({
          form: sshForm,
          ssh: window.api.ssh,
          recordSshRepoReadoptions,
          setSshTargetsMetadata,
          recordFeatureInteraction,
          onSavedTarget: (target) => {
            savedTarget = target
          }
        })
        if (outcome === 'saved') {
          onSshTargetSaved?.()
          if (savedTarget) {
            setIsSaving(false)
            await startConnectAndBrowse(savedTarget)
          } else {
            closeAndReset()
          }
        }
      },
      () => setIsSaving(false)
    )
  }

  const loadSshConfigHosts = async (query = '', options?: { refresh?: boolean }) => {
    searchQuery.current = query
    const gen = ++searchGen.current
    setPicker((p) => ({ ...p, loading: true, error: null }))
    const res = await loadSshConfigHostsForPicker(window.api.ssh, {
      query,
      ...(options?.refresh ? { refresh: true } : {})
    })
    if (gen !== searchGen.current) {
      return
    }
    setPicker(
      res.ok
        ? { ...res.result, loading: false, error: null }
        : { ...EMPTY_PICKER, loading: false, error: res.error }
    )
  }

  const selectSshConfigHost = async (host: SshConfigHostSummary) => {
    if (host.alreadyInOrca) {
      const targets = (await window.api.ssh.listTargets().catch(() => [])) ?? []
      const existing = targets.find((x) => x.configHost === host.alias || x.label === host.alias)
      if (existing) {
        return startConnectAndBrowse(existing)
      }
    }
    const gen = ++resolveGen.current
    setResolvingAlias(host.alias)
    const resolved = await prefillFormFromSshConfigHost(host, window.api.ssh).catch((error) => {
      if (gen === resolveGen.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerResolveFailed',
                'Failed to resolve that SSH config host.'
              )
        )
      }
      return 'error' as const
    })
    if (gen !== resolveGen.current) {
      return
    }
    setResolvingAlias(null)
    if (resolved === 'error' || !resolved) {
      if (!resolved) {
        toast.error(
          t(
            'auto.components.sidebar.AddRemoteHostDialog.sshConfigPickerResolveFailed',
            'Failed to resolve that SSH config host.'
          )
        )
      }
      return
    }
    let savedTarget: SshTarget | null = null
    const outcome = await saveNewSshHostFromForm({
      form: resolved.form,
      ssh: window.api.ssh,
      recordSshRepoReadoptions,
      setSshTargetsMetadata,
      recordFeatureInteraction,
      onSavedTarget: (target) => {
        savedTarget = target
      }
    })
    if (outcome === 'saved' && savedTarget) {
      onSshTargetSaved?.()
      await startConnectAndBrowse(savedTarget)
      return
    }
    setSshForm(resolved.form)
    setPreferAdvancedOpen(resolved.preferAdvancedOpen)
    setConfigFilledAlias(host.alias)
    setSshView('form')
  }

  const saveRemoteServer = async () => {
    setIsSaving(true)
    await runWithFinally(
      async () => {
        if (await saveRemoteServerFromForm({ serverName, pairingCode, allowLoopback })) {
          closeAndReset()
        }
      },
      () => setIsSaving(false)
    )
  }

  const showConfigPicker = renderMode === 'ssh' && sshView === 'config-picker'

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && close()}>
      <DialogContent className="sm:max-w-xl">
        <div
          className={
            showConfigPicker
              ? 'flex max-h-[min(85vh,520px)] min-h-0 flex-1 flex-col overflow-hidden'
              : 'scrollbar-sleek max-h-[min(85vh,520px)] overflow-y-auto'
          }
        >
          {showConfigPicker ? (
            <AddRemoteHostSshConfigPicker
              hosts={picker.hosts}
              totalHostCount={picker.totalHostCount}
              newHostCount={picker.newHostCount}
              matchesTruncated={picker.hasMore}
              isLoading={picker.loading}
              isBulkImporting={isBulkImporting}
              resolvingAlias={resolvingAlias}
              loadError={picker.error}
              onSelect={(host) => void selectSshConfigHost(host)}
              onQueryChange={(query) => void loadSshConfigHosts(query)}
              onRetry={() => void loadSshConfigHosts(searchQuery.current, { refresh: true })}
              onBack={() => {
                resolveGen.current += 1
                setResolvingAlias(null)
                setSshView('form')
              }}
              onAddAllToOrca={() => {
                setIsBulkImporting(true)
                void runWithFinally(
                  async () => {
                    const res = await addAllSshConfigHostsToOrca({
                      ssh: window.api.ssh,
                      recordSshRepoReadoptions,
                      setSshTargetsMetadata,
                      recordFeatureInteraction
                    })
                    if (res.kind === 'added') {
                      onSshTargetSaved?.()
                      closeAndReset()
                    } else if (res.kind === 'already-synced') {
                      await loadSshConfigHosts(searchQuery.current)
                    }
                  },
                  () => setIsBulkImporting(false)
                )
              }}
            />
          ) : renderMode === 'ssh' && sshView === 'remote-browse' && browsePhase ? (
            <RemoteSshConnectBrowseView
              phase={browsePhase}
              onRetry={activeTarget ? () => void startConnectAndBrowse(activeTarget) : undefined}
              onCancel={close}
              onWorkspaceOpened={() => closeAndReset(true)}
            />
          ) : renderMode === 'wsl' ? (
            <AddWslHostDialogBody
              key={wslDistro}
              initialDistro={wslDistro}
              adding={isSaving}
              onAddingChange={setIsSaving}
              onAdded={() => closeAndReset()}
              onCancel={close}
            />
          ) : renderMode === 'ssh' ? (
            <AddRemoteHostSshFormPanel
              form={sshForm}
              disabled={busy}
              preferAdvancedOpen={preferAdvancedOpen}
              configIdentityAlias={configFilledAlias}
              onFormChange={setSshForm}
              onSubmit={() => void saveSshHost()}
              onCancel={close}
              onFillFromConfig={() => {
                setSshView('config-picker')
                void loadSshConfigHosts('', { refresh: true })
              }}
            />
          ) : (
            <AddRemoteHostServerFormPanel
              name={serverName}
              pairingCode={pairingCode}
              parsedLink={parsedLink}
              allowLoopback={allowLoopback}
              disabled={busy}
              canSubmit={canSubmitServer}
              onNameChange={setServerName}
              onPairingCodeChange={(value) => {
                setPairingCode(value)
                setAllowLoopback(false)
              }}
              onAllowLoopbackChange={setAllowLoopback}
              onSubmit={() => void saveRemoteServer()}
              onCancel={close}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
