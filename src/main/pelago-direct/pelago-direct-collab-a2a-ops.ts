// Runtime execution of `a2a_list_peers` and `a2a_delegate` with outbound scrubbing, Plan/probe guards, and untrusted fencing.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import type { PelagoA2aTask } from '../../shared/pelago-a2a/pelago-a2a-contract'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubA2aOutboundText } from '../pelago-a2a/pelago-a2a-card-projector'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  checkAndRecordA2aProbeRateLimit,
  precheckCollabA2aDelegate,
  recordA2aDelegateRateLimit,
  resetA2aCollabRateLimitsForTests,
  safeA2aEndpointHost,
  scrubA2aOutboundValue,
  type PelagoDirectA2aPrecheckResult,
  type PelagoDirectA2aPrecheckSuccess
} from './pelago-direct-collab-a2a-precheck'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export {
  precheckCollabA2aDelegate,
  resetA2aCollabRateLimitsForTests,
  type PelagoDirectA2aPrecheckResult,
  type PelagoDirectA2aPrecheckSuccess
}

const MAX_A2A_RESULT_TEXT_CHARS = 12_000

async function mergeAllSecrets(extraSecrets?: readonly string[]): Promise<readonly string[]> {
  const vault = await collectActiveModelFabricVaultSecrets().catch(() => [])
  return extraSecrets?.length ? [...new Set([...vault, ...extraSecrets])] : vault
}

/** Lists owner-registered A2A peers and sanitized skills (throttling live probes and disabling probes in Plan mode). */
export async function listCollabA2aPeers(
  runtime: OrcaRuntimeService,
  _callerBot: Bot,
  input: {
    refreshPeerId?: string
    sessionId?: string
    interactionMode?: string
    secrets?: readonly string[]
  },
  signal?: AbortSignal
): Promise<{ result: Record<string, unknown>; untrustedSourceLabel: string }> {
  if (!runtime.pelagoA2a) {
    throw new Error('Cross-team A2A service is unavailable on this host.')
  }
  const secrets = await mergeAllSecrets(input.secrets)
  const scrub = (s: string) => scrubDirectToolText(s, secrets)
  if (input.refreshPeerId?.trim()) {
    if (input.interactionMode === 'plan' || input.interactionMode === 'ask') {
      throw new Error(
        `Live A2A peer probing (refresh_peer_id) is disabled in read-only ${input.interactionMode === 'ask' ? 'Ask' : 'Plan'} mode.`
      )
    }
    const snapBefore = await runtime.pelagoA2a.getSnapshot()
    const target = snapBefore.peers.find((p) => p.peerId === input.refreshPeerId!.trim())
    if (!target) {
      throw new Error(`Unknown A2A peer "${input.refreshPeerId.trim()}".`)
    }
    if (!target.enabled) {
      throw new Error(`A2A peer "${target.name}" is disabled and cannot be probed.`)
    }
    const probeErr = checkAndRecordA2aProbeRateLimit(input.sessionId ?? 'default', target, Date.now())
    if (probeErr) {
      throw new Error(probeErr)
    }
    await runtime.pelagoA2a.probePeer(target.peerId, signal)
  }
  const snap = await runtime.pelagoA2a.getSnapshot()
  const peers = snap.peers.map((p) => ({
    peerId: p.peerId,
    name: scrub(p.name),
    enabled: p.enabled,
    endpointHost: safeA2aEndpointHost(p.endpointUrl),
    health: p.lastProbeError ? 'error' : p.lastProbedAt ? 'healthy' : 'unprobed',
    skills: (p.cachedCard?.skills ?? []).slice(0, 32).map((s) => ({
      id: scrub(s.id),
      name: scrub(s.name),
      ...(s.description ? { description: scrub(s.description).slice(0, 280) } : {})
    }))
  }))
  return {
    result: { ok: true, count: peers.length, peers },
    untrustedSourceLabel: 'External A2A peer catalog (peer-supplied metadata)'
  }
}

function decodeA2aReplyParts(
  task: PelagoA2aTask,
  secrets: readonly string[]
): { summary: string; data: Record<string, unknown> } {
  const texts: string[] = []
  let data: Record<string, unknown> = {}
  const collect = (parts: unknown) => {
    if (!Array.isArray(parts)) {
      return
    }
    for (const part of parts) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        continue
      }
      const p = part as Record<string, unknown>
      if (p.kind === 'text' && typeof p.text === 'string' && p.text.trim()) {
        texts.push(scrubDirectToolText(p.text, secrets))
      } else if (
        p.kind === 'data' &&
        p.data &&
        typeof p.data === 'object' &&
        !Array.isArray(p.data) &&
        !hasForbiddenJsonKey(p.data)
      ) {
        const clean = scrubA2aOutboundValue(p.data, secrets)
        if (clean && typeof clean === 'object' && !Array.isArray(clean)) {
          data = { ...data, ...(clean as Record<string, unknown>) }
        }
      }
    }
  }
  collect(task.status.message?.parts)
  if (Array.isArray(task.artifacts)) {
    for (const art of task.artifacts) {
      if (art && typeof art === 'object') {
        collect(art.parts)
      }
    }
  }
  const summary = (
    texts.join('\n\n').trim() ||
    (typeof data.summary === 'string' ? data.summary : JSON.stringify(data))
  ).slice(0, MAX_A2A_RESULT_TEXT_CHARS)
  return { summary, data }
}

/** Dispatches a scrubbed, rate-limited, TOCTOU-verified cross-team A2A request and marks the reply untrusted. */
export async function delegateCollabA2a(
  runtime: OrcaRuntimeService,
  _callerBot: Bot,
  sessionId: string,
  input: {
    peerId: string
    prompt: string
    skillId?: string
    context?: Record<string, unknown>
    timeoutSeconds?: number
    secrets?: readonly string[]
    expectedToctouAnchor?: string | null
  },
  signal?: AbortSignal
): Promise<{ result: Record<string, unknown>; untrustedSourceLabel: string }> {
  const secrets = await mergeAllSecrets(input.secrets)
  const pre = await precheckCollabA2aDelegate({
    runtime,
    sessionId,
    peerId: input.peerId,
    skillId: input.skillId,
    prompt: input.prompt,
    context: input.context,
    vaultSecrets: secrets
  })
  if (!pre.ok) {
    throw new Error(pre.reason)
  }
  if (input.expectedToctouAnchor && pre.toctouAnchor !== input.expectedToctouAnchor) {
    throw new Error(
      'External A2A peer configuration changed between Founder approval and dispatch; refusing stale request.'
    )
  }
  recordA2aDelegateRateLimit(sessionId, pre.peerId, Date.now())
  const safePrompt = scrubA2aOutboundText(input.prompt.trim(), secrets)
  const safeContextRaw = input.context ? scrubA2aOutboundValue(input.context, secrets) : undefined
  const safeContext =
    safeContextRaw && typeof safeContextRaw === 'object' && !Array.isArray(safeContextRaw)
      ? (safeContextRaw as Record<string, unknown>)
      : undefined
  const timeoutMs = Math.max(5, Math.min(180, input.timeoutSeconds ?? 60)) * 1_000
  const { peer, task } = await runtime.pelagoA2a.sendToPeer({
    peerId: pre.peerId,
    skillId: pre.skillId,
    text: safePrompt,
    ...(safeContext ? { data: safeContext } : {}),
    messageId: `a2a_tool_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    timeoutMs,
    signal
  })
  const { summary, data } = decodeA2aReplyParts(task, secrets)
  const peerHost = (() => {
    try {
      return new URL(peer.endpointUrl || peer.cardUrl).host
    } catch {
      return ''
    }
  })()
  const safePeerName = scrubDirectToolText(peer.name, secrets)
  if (task.status.state !== 'completed') {
    const cleanReason = scrubDirectToolText(
      summary || `Remote A2A peer "${peer.name}" ended with state "${task.status.state}".`,
      secrets
    ).slice(0, 1_500)
    return {
      result: {
        ok: false,
        peerId: peer.peerId,
        peerName: safePeerName,
        ...(peerHost ? { endpointHost: peerHost } : {}),
        ...(pre.skillId ? { skillId: pre.skillId } : {}),
        remoteTaskId: task.id,
        state: task.status.state,
        summary: cleanReason,
        ...(Object.keys(data).length > 0 ? { data } : {})
      },
      untrustedSourceLabel: `External A2A peer "${safePeerName}" (${peer.peerId}) response`
    }
  }
  return {
    result: {
      ok: true,
      peerId: peer.peerId,
      peerName: safePeerName,
      ...(peerHost ? { endpointHost: peerHost } : {}),
      ...(pre.skillId ? { skillId: pre.skillId } : {}),
      remoteTaskId: task.id,
      state: task.status.state,
      summary,
      ...(Object.keys(data).length > 0 ? { data } : {})
    },
    untrustedSourceLabel: `External A2A peer "${safePeerName}" (${peer.peerId}) response`
  }
}
