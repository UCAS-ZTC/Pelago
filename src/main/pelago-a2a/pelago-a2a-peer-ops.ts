// Peer registry CRUD (atomic vault + config with rollback), Agent Card probing, and outbound dispatch.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_A2A_MAX_PEERS,
  type PelagoA2aPeerConfig,
  type PelagoA2aTask
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import { probePelagoA2aPeerCard, sendPelagoA2aPeerTask } from './pelago-a2a-client'
import { normalizeA2aCardUrl } from './pelago-a2a-client-helpers'
import type { PelagoA2aConfigStore } from './pelago-a2a-config-store'
import { maskA2aTokenTail, type PelagoA2aSecretVault } from './pelago-a2a-vault'

const CONTROL_CHAR_RE = /\p{Cc}/gu

export type PelagoA2aPeerOpsDeps = {
  configStore: PelagoA2aConfigStore
  vault: PelagoA2aSecretVault
  notifyChanged: () => void
}

/** Accepts a card's advertised RPC URL ONLY if it stays strictly on the same origin as `cardUrl`. */
function resolveSameOriginEndpointUrl(
  rawUrl: string | undefined,
  cardUrl: string,
  fallback: string
): string {
  if (!rawUrl?.trim()) {
    return fallback
  }
  try {
    const parsed = new URL(rawUrl.trim())
    const cardParsed = new URL(cardUrl)
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username ||
      parsed.password ||
      parsed.origin !== cardParsed.origin
    ) {
      return fallback
    }
    return parsed.toString()
  } catch {
    return fallback
  }
}

function originOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin
  } catch {
    return null
  }
}

export async function upsertPelagoA2aPeer(
  deps: PelagoA2aPeerOpsDeps,
  input: {
    peerId?: string
    name: string
    cardUrl: string
    endpointUrl?: string
    allowPrivateNetwork?: boolean
    authKind?: 'none' | 'bearer'
    bearerToken?: string | null
    enabled?: boolean
  }
): Promise<PelagoA2aPeerConfig> {
  const now = Date.now()
  const peerId = input.peerId ?? `a2apeer_${randomUUID().replace(/-/g, '').slice(0, 10)}`
  const canonicalCardUrl = normalizeA2aCardUrl(input.cardUrl)
  const cardOrigin = originOf(canonicalCardUrl)
  const explicitEndpoint = input.endpointUrl?.trim()
    ? new URL(input.endpointUrl.trim()).toString()
    : null
  if (explicitEndpoint && originOf(explicitEndpoint) !== cardOrigin) {
    throw new Error('A2A peer endpointUrl must share the same origin as cardUrl.')
  }
  const defaultEndpoint = new URL('/a2a', canonicalCardUrl).toString()
  let savedPeer: PelagoA2aPeerConfig | null = null

  await deps.configStore.mutate(async (cfg) => {
    const idx = cfg.peers.findIndex((p) => p.peerId === peerId)
    const prev = idx !== -1 ? cfg.peers[idx]! : null
    if (!prev && cfg.peers.length >= PELAGO_A2A_MAX_PEERS) {
      throw new Error(`Maximum A2A peers (${PELAGO_A2A_MAX_PEERS}) reached.`)
    }

    const originChanged = Boolean(
      prev && (originOf(prev.cardUrl) !== cardOrigin || originOf(prev.endpointUrl) !== cardOrigin)
    )
    const priorSecret = await deps.vault.getPeerToken(peerId).catch(() => null)
    const wantsNone = input.authKind === 'none' || input.bearerToken === null
    const incomingSecret =
      !wantsNone && typeof input.bearerToken === 'string' && input.bearerToken.trim()
        ? input.bearerToken.trim()
        : null
    // Never migrate an existing OS-keyring Bearer token across origins when origin changes without a new token.
    const dropSecret = wantsNone || (originChanged && incomingSecret === null)

    let secretMutated = false
    if (dropSecret) {
      if (priorSecret !== null) {
        await deps.vault.deletePeerToken(peerId)
        secretMutated = true
      }
    } else if (incomingSecret !== null) {
      await deps.vault.setPeerToken(peerId, incomingSecret)
      secretMutated = true
    }

    const rollbackSecret = async () => {
      if (!secretMutated) {
        return
      }
      await (
        priorSecret !== null
          ? deps.vault.setPeerToken(peerId, priorSecret)
          : deps.vault.deletePeerToken(peerId)
      ).catch(() => undefined)
    }

    try {
      const effectiveSecret = dropSecret ? null : (incomingSecret ?? priorSecret)
      const nextAuthKind = input.authKind ?? prev?.authKind ?? (effectiveSecret ? 'bearer' : 'none')
      const cardChanged = Boolean(prev && prev.cardUrl !== canonicalCardUrl)
      const resolvedEndpoint =
        explicitEndpoint ||
        (cardChanged || originChanged ? defaultEndpoint : prev?.endpointUrl || defaultEndpoint)

      savedPeer = {
        peerId,
        name: input.name.trim(),
        cardUrl: canonicalCardUrl,
        endpointUrl: resolvedEndpoint,
        allowPrivateNetwork: input.allowPrivateNetwork ?? prev?.allowPrivateNetwork ?? false,
        authKind: nextAuthKind,
        hasToken: Boolean(effectiveSecret),
        ...(effectiveSecret ? { tokenTail: maskA2aTokenTail(effectiveSecret) } : {}),
        enabled: input.enabled ?? prev?.enabled ?? true,
        cachedCard: cardChanged ? null : (prev?.cachedCard ?? null),
        lastProbedAt: cardChanged ? null : (prev?.lastProbedAt ?? null),
        lastProbeError: cardChanged ? null : (prev?.lastProbeError ?? null),
        createdAt: prev?.createdAt ?? now,
        updatedAt: now
      }
      const nextPeers =
        idx !== -1
          ? cfg.peers.map((p, i) => (i === idx ? savedPeer! : p))
          : [...cfg.peers, savedPeer!]
      return { ...cfg, peers: nextPeers }
    } catch (error) {
      await rollbackSecret()
      throw error
    }
  })

  deps.notifyChanged()
  return savedPeer!
}

export async function probePelagoA2aPeer(
  deps: PelagoA2aPeerOpsDeps,
  peerId: string,
  signal?: AbortSignal
): Promise<PelagoA2aPeerConfig> {
  const cfg = await deps.configStore.read()
  const peer = cfg.peers.find((p) => p.peerId === peerId)
  if (!peer) {
    throw new Error(`A2A peer not found: ${peerId}`)
  }
  const token = peer.authKind === 'bearer' ? await deps.vault.getPeerToken(peerId) : null
  const now = Date.now()
  let updatedPeer = peer
  try {
    const card = await probePelagoA2aPeerCard({
      cardUrl: peer.cardUrl,
      allowPrivateNetwork: peer.allowPrivateNetwork,
      bearerToken: token,
      signal
    })
    await deps.configStore.mutate((cur) => ({
      ...cur,
      peers: cur.peers.map((p) => {
        if (p.peerId !== peerId || p.cardUrl !== peer.cardUrl) {
          return p
        }
        const safeEndpoint = resolveSameOriginEndpointUrl(card.url, p.cardUrl, p.endpointUrl)
        updatedPeer = {
          ...p,
          endpointUrl: safeEndpoint,
          cachedCard: card,
          lastProbedAt: now,
          lastProbeError: null,
          updatedAt: now
        }
        return updatedPeer
      })
    }))
  } catch (error) {
    const secrets = token ? [token] : []
    const rawMsg = error instanceof Error ? error.message : 'Probe failed'
    const errMsg = scrubDirectToolText(rawMsg, secrets).replace(CONTROL_CHAR_RE, ' ').slice(0, 240)
    await deps.configStore.mutate((cur) => ({
      ...cur,
      peers: cur.peers.map((p) => {
        if (p.peerId !== peerId || p.cardUrl !== peer.cardUrl) {
          return p
        }
        updatedPeer = { ...p, lastProbedAt: now, lastProbeError: errMsg, updatedAt: now }
        return updatedPeer
      })
    }))
    deps.notifyChanged()
    throw new Error(errMsg)
  }
  deps.notifyChanged()
  return updatedPeer
}

export async function removePelagoA2aPeer(
  deps: PelagoA2aPeerOpsDeps,
  peerId: string
): Promise<{ removed: boolean }> {
  let removed = false
  await deps.configStore.mutate(async (cfg) => {
    const next = cfg.peers.filter((p) => p.peerId !== peerId)
    removed = next.length !== cfg.peers.length
    await deps.vault.deletePeerToken(peerId).catch(() => undefined)
    return { ...cfg, peers: next }
  })
  if (removed) {
    deps.notifyChanged()
  }
  return { removed }
}

export async function sendToPelagoA2aPeer(
  deps: PelagoA2aPeerOpsDeps,
  input: {
    messageId?: string
    peerId: string
    skillId?: string
    text: string
    data?: Record<string, unknown>
    timeoutMs?: number
    signal?: AbortSignal
  }
): Promise<{ peer: PelagoA2aPeerConfig; task: PelagoA2aTask }> {
  const cfg = await deps.configStore.read()
  const peer = cfg.peers.find((p) => p.peerId === input.peerId)
  if (!peer) {
    throw new Error(`A2A peer not found: ${input.peerId}`)
  }
  if (!peer.enabled) {
    throw new Error(`A2A peer "${peer.name}" is disabled.`)
  }
  const token = peer.authKind === 'bearer' ? await deps.vault.getPeerToken(peer.peerId) : null
  try {
    const task = await sendPelagoA2aPeerTask({
      messageId: input.messageId,
      endpointUrl: peer.endpointUrl,
      allowPrivateNetwork: peer.allowPrivateNetwork,
      bearerToken: token,
      skillId: input.skillId,
      text: input.text,
      data: input.data,
      timeoutMs: input.timeoutMs,
      preferStreaming: peer.cachedCard ? peer.cachedCard.capabilities.streaming : true,
      signal: input.signal
    })
    return { peer, task }
  } catch (error) {
    const secrets = token ? [token] : []
    const rawMsg = error instanceof Error ? error.message : 'Remote A2A request failed.'
    throw new Error(
      scrubDirectToolText(rawMsg, secrets).replace(CONTROL_CHAR_RE, ' ').slice(0, 400)
    )
  }
}
