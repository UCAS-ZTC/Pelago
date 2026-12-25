// Outbound A2A Peer Registry card: register external teams, probe Agent Cards, zero-cost Ping, Test Run, and remove.
import { useState } from 'react'
import { Globe, Loader2, Plus, Save, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import {
  probePelagoA2aPeerRpc,
  removePelagoA2aPeerRpc,
  sendPelagoA2aPeerTaskRpc,
  upsertPelagoA2aPeerRpc,
  type PelagoA2aRpcTarget
} from './pelago-a2a-client'
import {
  formatA2aErrorMessage,
  formatA2aPingSummary,
  formatA2aTaskResultSummary,
  labelA2aTaskState
} from './pelago-a2a-peer-format'
import { PelagoA2aPeerRow } from './PelagoA2aPeerRow'

export function PelagoA2aPeersCard({
  peers,
  target,
  offline,
  onChanged
}: {
  peers: readonly PelagoA2aPeerConfig[]
  target: PelagoA2aRpcTarget
  offline: boolean
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [editingPeerId, setEditingPeerId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [cardUrl, setCardUrl] = useState('')
  const [bearerToken, setBearerToken] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [allowPrivate, setAllowPrivate] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<{ peerName: string; summary: string } | null>(null)
  const editingPeer = editingPeerId ? (peers.find((p) => p.peerId === editingPeerId) ?? null) : null
  const formLocked = busyId !== null || offline
  const isSavingForm =
    busyId === 'add' || (editingPeer !== null && busyId === `edit:${editingPeer.peerId}`)
  const missingPeerInputs = !name.trim() || !cardUrl.trim()
  const addPeerDisabledReason =
    !formLocked && missingPeerInputs
      ? t('pelago.a2a.addPeerDisabledReason', 'Enter both the peer name and Agent Card URL first.')
      : undefined

  const resetForm = () => {
    setEditingPeerId(null)
    setName('')
    setCardUrl('')
    setBearerToken('')
    setClearToken(false)
    setAllowPrivate(false)
  }

  const startEditPeer = (peer: PelagoA2aPeerConfig) => {
    setEditingPeerId(peer.peerId)
    setName(peer.name)
    setCardUrl(peer.cardUrl)
    setBearerToken('')
    setClearToken(false)
    setAllowPrivate(peer.allowPrivateNetwork)
  }

  const runPeerOp = async (id: string, fn: () => Promise<void>) => {
    if (busyId || offline) {
      return
    }
    setBusyId(id)
    await runWithFinally(
      async () => {
        try {
          await fn()
          onChanged()
        } catch (err) {
          toast.error(formatA2aErrorMessage(err instanceof Error ? err.message : null, t).message)
        }
      },
      () => setBusyId(null)
    )
  }

  const handleSavePeer = () => {
    if (!name.trim() || !cardUrl.trim()) {
      toast.error(t('pelago.a2a.peerFieldsRequired', 'Peer name and Agent Card URL are required.'))
      return
    }
    const currentEditing = editingPeer
    void runPeerOp(currentEditing ? `edit:${currentEditing.peerId}` : 'add', async () => {
      const token = bearerToken.trim()
      const authKind = token
        ? 'bearer'
        : currentEditing && !clearToken && currentEditing.hasToken
          ? 'bearer'
          : 'none'
      const res = await upsertPelagoA2aPeerRpc(
        {
          ...(currentEditing ? { peerId: currentEditing.peerId, enabled: currentEditing.enabled } : {}),
          name: name.trim(),
          cardUrl: cardUrl.trim(),
          allowPrivateNetwork: allowPrivate,
          authKind,
          ...(token ? { bearerToken: token } : clearToken ? { bearerToken: null } : {})
        },
        target
      )
      resetForm()
      toast.success(
        currentEditing
          ? t('pelago.a2a.peerUpdated', 'Updated A2A peer "{{name}}".', { name: res.peer.name })
          : t('pelago.a2a.peerAdded', 'Added A2A peer "{{name}}". Click Probe to discover skills.', {
              name: res.peer.name
            })
      )
    })
  }

  const handleTogglePeerEnabled = (peer: PelagoA2aPeerConfig, enabled: boolean) => {
    void runPeerOp(`toggle:${peer.peerId}`, async () => {
      await upsertPelagoA2aPeerRpc(
        {
          peerId: peer.peerId,
          name: peer.name,
          cardUrl: peer.cardUrl,
          endpointUrl: peer.endpointUrl,
          allowPrivateNetwork: peer.allowPrivateNetwork,
          authKind: peer.authKind,
          enabled
        },
        target
      )
      toast.success(
        enabled
          ? t('pelago.a2a.peerEnabled', 'Enabled A2A peer "{{name}}".', { name: peer.name })
          : t('pelago.a2a.peerDisabled', 'Disabled A2A peer "{{name}}".', { name: peer.name })
      )
    })
  }

  const savePeerButton = (
    <Button size="xs" disabled={formLocked || missingPeerInputs} onClick={handleSavePeer}>
      {editingPeer ? (
        <>
          {isSavingForm ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Save className="size-3" aria-hidden />
          )}
          {t('pelago.common.save', 'Save')}
        </>
      ) : (
        <>
          {isSavingForm ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Plus className="size-3" aria-hidden />
          )}
          {t('pelago.a2a.addPeer', 'Add Peer')}
        </>
      )}
    </Button>
  )

  return (
    <section className="@container flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex items-center gap-2">
        <Globe className="size-4 text-primary" aria-hidden />
        <h3 className="text-sm font-semibold text-foreground">
          {t('pelago.a2a.peersTitle', 'External A2A Peers ({{n}})', { n: peers.length })}
        </h3>
      </div>
      <p className="text-2xs text-muted-foreground">
        {t(
          'pelago.a2a.peersDesc',
          'Connect external Pelago instances or third-party A2A agents. Use their Peer ID inside any SOP Pipeline Remote A2A step with local 0-token verification.'
        )}
      </p>

      <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
        {editingPeer ? (
          <div className="flex items-center justify-between gap-2 text-3xs font-medium text-primary">
            <span>
              {t('pelago.a2a.editingPeerBanner', 'Editing peer "{{name}}" ({{id}})', {
                name: editingPeer.name,
                id: editingPeer.peerId
              })}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={formLocked}
              onClick={resetForm}
            >
              <X className="size-3" aria-hidden />
              {t('pelago.common.cancel', 'Cancel')}
            </Button>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
          <Input
            density="compact"
            disabled={formLocked}
            value={name}
            placeholder={t('pelago.a2a.peerNamePlaceholder', 'Peer Name (e.g. Finance AI Team)')}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            variant="code"
            density="compact"
            disabled={formLocked}
            value={cardUrl}
            placeholder="https://team.example.com/.well-known/agent-card.json"
            onChange={(e) => setCardUrl(e.target.value)}
          />
        </div>
        <div className="w-full">
          <Input
            type="password"
            autoComplete="off"
            density="compact"
            disabled={formLocked}
            className="w-full"
            value={bearerToken}
            placeholder={
              editingPeer?.hasToken && !clearToken
                ? t(
                    'pelago.a2a.peerTokenKeepPlaceholder',
                    'Leave blank to keep saved Bearer token ({{tail}})',
                    { tail: editingPeer.tokenTail ?? '••••' }
                  )
                : t(
                    'pelago.a2a.peerTokenPlaceholder',
                    'Bearer Token (optional, sealed in OS keyring)'
                  )
            }
            onChange={(e) => {
              setBearerToken(e.target.value)
              if (e.target.value.trim()) {
                setClearToken(false)
              }
            }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            {editingPeer?.hasToken ? (
              <label className="flex items-center gap-1.5 text-3xs text-muted-foreground">
                <Switch
                  checked={clearToken}
                  disabled={formLocked}
                  onCheckedChange={setClearToken}
                />
                <span>{t('pelago.a2a.clearPeerToken', 'Clear token')}</span>
              </label>
            ) : null}
            <label className="flex items-center gap-1.5 text-3xs text-muted-foreground">
              <Switch
                checked={allowPrivate}
                disabled={formLocked}
                onCheckedChange={setAllowPrivate}
              />
              <span>{t('pelago.a2a.allowPrivateLabel', 'Allow LAN / Loopback')}</span>
            </label>
          </div>
          {addPeerDisabledReason ? (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className="inline-flex cursor-not-allowed"
                    title={addPeerDisabledReason}
                  >
                    {savePeerButton}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {addPeerDisabledReason}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            savePeerButton
          )}
        </div>
      </div>

      {testResult ? (
        <div className="rounded-lg border border-border bg-muted/30 p-2.5 text-3xs">
          <div className="font-semibold text-foreground">{testResult.peerName}</div>
          <p className="mt-1 line-clamp-6 whitespace-pre-wrap font-mono text-muted-foreground">
            {testResult.summary}
          </p>
        </div>
      ) : null}

      {peers.length === 0 ? (
        <p className="py-3 text-center text-2xs text-muted-foreground">
          {t('pelago.a2a.noPeers', 'No external A2A peers registered yet.')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {peers.map((peer) => {
            const peerBusyAction =
              busyId === `probe:${peer.peerId}`
                ? 'probe'
                : busyId === `ping:${peer.peerId}`
                  ? 'ping'
                  : busyId === `run:${peer.peerId}`
                    ? 'test'
                    : busyId === `delete:${peer.peerId}`
                      ? 'delete'
                      : busyId === `toggle:${peer.peerId}`
                        ? 'toggle'
                        : null
            return (
            <PelagoA2aPeerRow
              key={peer.peerId}
              peer={peer}
              disabled={formLocked}
              busyAction={peerBusyAction}
              onToggleEnabled={(checked) => handleTogglePeerEnabled(peer, checked)}
              onEdit={() => startEditPeer(peer)}
              onProbe={() =>
                void runPeerOp(`probe:${peer.peerId}`, async () => {
                  const res = await probePelagoA2aPeerRpc(peer.peerId, target)
                  toast.success(
                    t('pelago.a2a.probedOk', 'Discovered {{n}} skill(s) on "{{name}}".', {
                      n: res.peer.cachedCard?.skills.length ?? 0,
                      name: res.peer.name
                    })
                  )
                })
              }
              onPing={() =>
                void runPeerOp(`ping:${peer.peerId}`, async () => {
                  const startedAt = performance.now()
                  const res = await probePelagoA2aPeerRpc(peer.peerId, target)
                  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt))
                  setTestResult({
                    peerName: t('pelago.a2a.pingOkTitle', '{{name}} (Ping OK)', {
                      name: res.peer.name
                    }),
                    summary: formatA2aPingSummary(res.peer, latencyMs, t)
                  })
                })
              }
              onTestRun={() =>
                void runPeerOp(`run:${peer.peerId}`, async () => {
                  const firstSkill = peer.cachedCard?.skills[0]?.id
                  const res = await sendPelagoA2aPeerTaskRpc(
                    {
                      peerId: peer.peerId,
                      ...(firstSkill ? { skillId: firstSkill } : {}),
                      text: t(
                        'pelago.a2a.testRunDefaultPrompt',
                        'Test run from Pelago Cross-Team A2A.'
                      )
                    },
                    target
                  )
                  setTestResult({
                    peerName: t('pelago.a2a.taskResultTitle', '{{name}} ({{state}})', {
                      name: peer.name,
                      state: labelA2aTaskState(res.task.status.state, t)
                    }),
                    summary: formatA2aTaskResultSummary(res.task, t)
                  })
                })
              }
              onDelete={() =>
                void runPeerOp(`delete:${peer.peerId}`, async () => {
                  await removePelagoA2aPeerRpc(peer.peerId, target)
                  if (editingPeerId === peer.peerId) {
                    resetForm()
                  }
                  toast.success(t('pelago.a2a.peerRemoved', 'Peer removed.'))
                })
              }
            />
            )
          })}
        </ul>
      )}
    </section>
  )
}
