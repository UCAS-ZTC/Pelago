// Outbound A2A Peer Registry card: register external teams, probe Agent Cards, test-send, and remove.
import { useState } from 'react'
import { Globe, Plus, RefreshCw, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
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
  const [name, setName] = useState('')
  const [cardUrl, setCardUrl] = useState('')
  const [bearerToken, setBearerToken] = useState('')
  const [allowPrivate, setAllowPrivate] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<{ peerName: string; summary: string } | null>(null)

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
          toast.error(
            err instanceof Error ? err.message : t('pelago.a2a.opFailed', 'A2A action failed.')
          )
        }
      },
      () => setBusyId(null)
    )
  }

  const handleAddPeer = () => {
    if (!name.trim() || !cardUrl.trim()) {
      toast.error(t('pelago.a2a.peerFieldsRequired', 'Peer name and Agent Card URL are required.'))
      return
    }
    void runPeerOp('add', async () => {
      const token = bearerToken.trim()
      const res = await upsertPelagoA2aPeerRpc(
        {
          name: name.trim(),
          cardUrl: cardUrl.trim(),
          allowPrivateNetwork: allowPrivate,
          authKind: token ? 'bearer' : 'none',
          ...(token ? { bearerToken: token } : {})
        },
        target
      )
      setName('')
      setCardUrl('')
      setBearerToken('')
      setAllowPrivate(false)
      toast.success(
        t('pelago.a2a.peerAdded', 'Added A2A peer "{{name}}". Click Probe to discover skills.', {
          name: res.peer.name
        })
      )
    })
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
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
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            density="compact"
            value={name}
            placeholder={t('pelago.a2a.peerNamePlaceholder', 'Peer Name (e.g. Finance AI Team)')}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            variant="code"
            density="compact"
            value={cardUrl}
            placeholder="https://team.example.com/.well-known/agent-card.json"
            onChange={(e) => setCardUrl(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="password"
            autoComplete="off"
            density="compact"
            className="min-w-44 flex-1"
            value={bearerToken}
            placeholder={t(
              'pelago.a2a.peerTokenPlaceholder',
              'Bearer Token (optional, sealed in OS keyring)'
            )}
            onChange={(e) => setBearerToken(e.target.value)}
          />
          <label className="flex items-center gap-1.5 text-3xs text-muted-foreground">
            <Switch checked={allowPrivate} onCheckedChange={setAllowPrivate} />
            <span>{t('pelago.a2a.allowPrivateLabel', 'Allow LAN / Loopback')}</span>
          </label>
          <Button
            size="xs"
            disabled={busyId !== null || offline || !name.trim() || !cardUrl.trim()}
            onClick={handleAddPeer}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.a2a.addPeer', 'Add Peer')}
          </Button>
        </div>
      </div>

      {testResult ? (
        <div className="rounded-lg border border-border bg-muted/30 p-2.5 text-3xs">
          <div className="font-semibold text-foreground">{testResult.peerName}</div>
          <p className="mt-1 line-clamp-4 whitespace-pre-wrap font-mono text-muted-foreground">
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
          {peers.map((peer) => (
            <li
              key={peer.peerId}
              className="flex flex-col gap-1.5 rounded-lg border bg-background p-3 text-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-foreground">{peer.name}</span>
                    <Badge variant="outline">
                      <span className="font-mono">{peer.peerId}</span>
                    </Badge>
                    {peer.hasToken ? (
                      <Badge variant="secondary">
                        <span className="font-mono">Bearer {peer.tokenTail}</span>
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-3xs text-muted-foreground">
                    {peer.cardUrl}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busyId !== null || offline}
                    onClick={() =>
                      void runPeerOp(peer.peerId, async () => {
                        const res = await probePelagoA2aPeerRpc(peer.peerId, target)
                        toast.success(
                          t('pelago.a2a.probedOk', 'Discovered {{n}} skill(s) on "{{name}}".', {
                            n: res.peer.cachedCard?.skills.length ?? 0,
                            name: res.peer.name
                          })
                        )
                      })
                    }
                  >
                    <RefreshCw className="size-3" aria-hidden />
                    {t('pelago.a2a.probe', 'Probe')}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busyId !== null || offline || !peer.enabled}
                    onClick={() =>
                      void runPeerOp(peer.peerId, async () => {
                        const firstSkill = peer.cachedCard?.skills[0]?.id
                        const res = await sendPelagoA2aPeerTaskRpc(
                          {
                            peerId: peer.peerId,
                            ...(firstSkill ? { skillId: firstSkill } : {}),
                            text: 'Health ping from Pelago Cross-Team A2A.'
                          },
                          target
                        )
                        const part = res.task.status.message?.parts.find((p) => p.kind === 'text')
                        setTestResult({
                          peerName: `${peer.name} (${res.task.status.state})`,
                          summary:
                            part && part.kind === 'text'
                              ? part.text
                              : JSON.stringify(res.task.status)
                        })
                      })
                    }
                  >
                    <Send className="size-3" aria-hidden />
                    {t('pelago.a2a.testSend', 'Ping')}
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={busyId !== null || offline}
                    aria-label={t('pelago.common.delete', 'Delete')}
                    onClick={() =>
                      void runPeerOp(peer.peerId, async () => {
                        await removePelagoA2aPeerRpc(peer.peerId, target)
                        toast.success(t('pelago.a2a.peerRemoved', 'Peer removed.'))
                      })
                    }
                  >
                    <Trash2 className="size-3" aria-hidden />
                  </Button>
                </div>
              </div>
              {peer.lastProbeError ? (
                <div className="text-3xs text-destructive">{peer.lastProbeError}</div>
              ) : null}
              {peer.cachedCard && peer.cachedCard.skills.length > 0 ? (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {peer.cachedCard.skills.map((s) => (
                    <Badge key={s.id} variant="outline">
                      <span className="font-mono">{s.id}</span>
                    </Badge>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
