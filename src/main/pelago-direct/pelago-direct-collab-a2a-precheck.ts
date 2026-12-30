// Precheck, sliding-window burst rate-limiting, outbound secret/path scrubbing, and TOCTOU anchor helpers for native A2A tools.
import type { PelagoA2aPeerConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubA2aOutboundText } from '../pelago-a2a/pelago-a2a-card-projector'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { containsOutboundSecret } from './pelago-direct-web-fetch-client'

const RATE_LIMIT_WINDOW_MS = 5 * 60_000
const MAX_A2A_CALLS_PER_SESSION_WINDOW = 6
const MAX_A2A_CALLS_PER_PEER_WINDOW = 12
const MAX_PROBE_CALLS_PER_SESSION_WINDOW = 4
const PROBE_COOLDOWN_MS = 60_000
const MAX_TRACKED_BUCKETS = 512
const MAX_A2A_PROMPT_CHARS = 16_000
const MAX_A2A_CONTEXT_JSON_CHARS = 32_000
const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'absolutePath'])

const sessionCallTimestamps = new Map<string, number[]>()
const peerCallTimestamps = new Map<string, number[]>()
const sessionProbeTimestamps = new Map<string, number[]>()

export function resetA2aCollabRateLimitsForTests(): void {
  sessionCallTimestamps.clear()
  peerCallTimestamps.clear()
  sessionProbeTimestamps.clear()
}

function sweepExpiredBuckets(map: Map<string, number[]>, now: number): void {
  const cutoff = now - RATE_LIMIT_WINDOW_MS
  for (const [key, list] of map.entries()) {
    const kept = list.filter((ts) => ts >= cutoff)
    if (kept.length === 0) {
      map.delete(key)
    } else if (kept.length !== list.length) {
      map.set(key, kept)
    }
  }
}

function readWindow(map: Map<string, number[]>, key: string, now: number): number[] {
  const cutoff = now - RATE_LIMIT_WINDOW_MS
  const existing = map.get(key)
  if (!existing) {
    return []
  }
  const kept = existing.filter((ts) => ts >= cutoff)
  if (kept.length === 0) {
    map.delete(key)
  } else if (kept.length !== existing.length) {
    map.set(key, kept)
  }
  return kept
}

function pushWindow(map: Map<string, number[]>, key: string, now: number): void {
  if (map.size >= MAX_TRACKED_BUCKETS) {
    sweepExpiredBuckets(map, now)
  }
  const recent = readWindow(map, key, now)
  recent.push(now)
  map.set(key, recent)
}

export function checkA2aDelegateRateLimit(sessionId: string, peerId: string, now: number): string | null {
  if (readWindow(sessionCallTimestamps, sessionId, now).length >= MAX_A2A_CALLS_PER_SESSION_WINDOW) {
    return `A2A delegation rate limit reached (${MAX_A2A_CALLS_PER_SESSION_WINDOW} calls per 5 minutes in this session).`
  }
  if (readWindow(peerCallTimestamps, peerId, now).length >= MAX_A2A_CALLS_PER_PEER_WINDOW) {
    return `A2A delegation rate limit reached for peer "${peerId}" (${MAX_A2A_CALLS_PER_PEER_WINDOW} calls per 5 minutes).`
  }
  return null
}

export function recordA2aDelegateRateLimit(sessionId: string, peerId: string, now: number): void {
  pushWindow(sessionCallTimestamps, sessionId, now)
  pushWindow(peerCallTimestamps, peerId, now)
}

export function checkAndRecordA2aProbeRateLimit(
  sessionId: string,
  peer: Pick<PelagoA2aPeerConfig, 'peerId' | 'name' | 'lastProbedAt'>,
  now: number
): string | null {
  if (peer.lastProbedAt && now - peer.lastProbedAt < PROBE_COOLDOWN_MS) {
    return `Peer "${peer.name}" was probed recently; wait before refreshing again.`
  }
  if (readWindow(sessionProbeTimestamps, sessionId, now).length >= MAX_PROBE_CALLS_PER_SESSION_WINDOW) {
    return `A2A peer refresh rate limit reached (${MAX_PROBE_CALLS_PER_SESSION_WINDOW} probes per 5 minutes).`
  }
  pushWindow(sessionProbeTimestamps, sessionId, now)
  return null
}

export function safeA2aEndpointHost(endpointUrl: string): string {
  try {
    const parsed = new URL(endpointUrl)
    return parsed.host || parsed.hostname
  } catch {
    return 'unknown-host'
  }
}

/** Recursively scrubs secrets AND local OS file paths from both keys and string values. */
export function scrubA2aOutboundValue(value: unknown, secrets: readonly string[], depth = 6): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return scrubA2aOutboundText(value, secrets)
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => scrubA2aOutboundValue(item, secrets, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_PROTO_KEYS.has(k)) {
        continue
      }
      const cleanKey = scrubA2aOutboundText(k, secrets)
      if (!cleanKey || FORBIDDEN_PROTO_KEYS.has(cleanKey)) {
        continue
      }
      out[cleanKey] = scrubA2aOutboundValue(v, secrets, depth - 1)
    }
    return out
  }
  return value
}

export type PelagoDirectA2aPrecheckSuccess = {
  ok: true
  peerId: string
  peerName: string
  endpointHost: string
  endpointUrl: string
  skillId?: string
  allowPrivateNetwork: boolean
  peerUpdatedAt: number
  toctouAnchor: string
}

export type PelagoDirectA2aPrecheckResult =
  | PelagoDirectA2aPrecheckSuccess
  | { ok: false; reason: string }

export function buildPeerToctouAnchor(peer: PelagoA2aPeerConfig, skillId?: string): string {
  return JSON.stringify([
    peer.peerId,
    peer.endpointUrl,
    peer.allowPrivateNetwork === true,
    peer.authKind,
    peer.hasToken,
    peer.tokenTail ?? '',
    peer.updatedAt,
    peer.enabled,
    skillId ?? ''
  ])
}

/** Pre-validates peer registration, enabled flag, skill allowlist, outbound secret redline, and burst rate limits. */
export async function precheckCollabA2aDelegate(args: {
  runtime: OrcaRuntimeService
  sessionId: string
  peerId: string
  skillId?: string
  prompt: string
  context?: Record<string, unknown>
  vaultSecrets?: readonly string[]
  skipRateLimitCheck?: boolean
}): Promise<PelagoDirectA2aPrecheckResult> {
  const peerId = args.peerId.trim()
  const prompt = args.prompt.trim()
  const rawSkillId = args.skillId?.trim() || undefined
  if (!peerId) {
    return { ok: false, reason: 'a2a_delegate requires a non-empty registered "peer_id".' }
  }
  if (/^https?:\/\//i.test(peerId)) {
    return {
      ok: false,
      reason: 'a2a_delegate only accepts an owner-registered peer_id from a2a_list_peers (raw URLs are forbidden).'
    }
  }
  if (!prompt || prompt.length > MAX_A2A_PROMPT_CHARS) {
    return { ok: false, reason: `a2a_delegate "prompt" must be 1..${MAX_A2A_PROMPT_CHARS} characters.` }
  }
  const secrets = [
    ...(args.vaultSecrets ?? []),
    ...(await collectActiveModelFabricVaultSecrets().catch(() => []))
  ]
  if (rawSkillId) {
    if (containsOutboundSecret(rawSkillId, secrets)) {
      return { ok: false, reason: 'Refusing a2a_delegate because skill_id appears to contain secret material.' }
    }
    const scrubbedSkill = scrubA2aOutboundText(rawSkillId, secrets)
    if (scrubbedSkill !== rawSkillId || /[\\/]/.test(rawSkillId)) {
      return { ok: false, reason: 'Invalid skill_id: must be a registered peer skill identifier without paths or secrets.' }
    }
  }
  if (containsOutboundSecret(prompt, secrets)) {
    return {
      ok: false,
      reason: 'Refusing a2a_delegate because the outbound prompt appears to contain secret material.'
    }
  }
  if (args.context !== undefined) {
    if (hasForbiddenJsonKey(args.context)) {
      return { ok: false, reason: 'a2a_delegate context_json contains forbidden keys.' }
    }
    const serialized = JSON.stringify(args.context)
    if (serialized.length > MAX_A2A_CONTEXT_JSON_CHARS) {
      return { ok: false, reason: `a2a_delegate context_json exceeds ${MAX_A2A_CONTEXT_JSON_CHARS} chars.` }
    }
    if (containsOutboundSecret(serialized, secrets)) {
      return {
        ok: false,
        reason: 'Refusing a2a_delegate because context_json appears to contain secret material.'
      }
    }
  }
  if (!args.skipRateLimitCheck) {
    const rateErr = checkA2aDelegateRateLimit(args.sessionId, peerId, Date.now())
    if (rateErr) {
      return { ok: false, reason: rateErr }
    }
  }
  if (!args.runtime.pelagoA2a) {
    return { ok: false, reason: 'Cross-team A2A service is unavailable on this host.' }
  }
  const snap = await args.runtime.pelagoA2a.getSnapshot()
  const peer = snap.peers.find((p) => p.peerId === peerId)
  if (!peer) {
    return {
      ok: false,
      reason: `Unknown A2A peer "${peerId}". Call a2a_list_peers to inspect owner-registered peers.`
    }
  }
  if (
    !peer.enabled &&
    !hasMatterOutsideToolGrant({
      sessionId: args.sessionId,
      targetKind: 'tool_a2a',
      canonicalTarget: peer.peerId
    })
  ) {
    return { ok: false, reason: `A2A peer "${peer.name}" (${peer.peerId}) is currently disabled.` }
  }
  const cachedSkills = peer.cachedCard?.skills ?? []
  if (rawSkillId && cachedSkills.length > 0 && !cachedSkills.some((s) => s.id === rawSkillId)) {
    // Do NOT reflect arbitrary remote-peer skill IDs into an unfenced error message; direct model to fenced a2a_list_peers.
    return {
      ok: false,
      reason: `Skill "${rawSkillId}" is not advertised by peer "${peer.name}". Call a2a_list_peers to inspect advertised skills.`
    }
  }
  return {
    ok: true,
    peerId: peer.peerId,
    peerName: peer.name,
    endpointHost: safeA2aEndpointHost(peer.endpointUrl),
    endpointUrl: peer.endpointUrl,
    ...(rawSkillId ? { skillId: rawSkillId } : {}),
    allowPrivateNetwork: peer.allowPrivateNetwork === true,
    peerUpdatedAt: peer.updatedAt,
    toctouAnchor: buildPeerToctouAnchor(peer, rawSkillId)
  }
}
