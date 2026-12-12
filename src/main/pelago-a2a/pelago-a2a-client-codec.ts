// Bounded JSON decoder, Agent Card validator, and strict A2A Task validator for Pelago A2A outbound client.
import type {
  PelagoA2aAgentCard,
  PelagoA2aMessage,
  PelagoA2aMessagePart,
  PelagoA2aTask,
  PelagoA2aTaskArtifact
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import {
  PELAGO_TASK_STATES,
  type PelagoTaskState
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'

const MAX_RESPONSE_BYTES = 512 * 1024
const CONTROL_CHAR_RE = /\p{Cc}/u
const TASK_STATE_SET = new Set<string>(PELAGO_TASK_STATES)

function cleanBoundedText(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.replace(CONTROL_CHAR_RE, ' ').trim().slice(0, maxLen) : ''
}

export async function readBoundedA2aResponseJson(response: Response): Promise<unknown> {
  if (!response.body) {
    return null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (value) {
        total += value.byteLength
        if (total > MAX_RESPONSE_BYTES) {
          await reader.cancel().catch(() => undefined)
          throw new Error(`Remote A2A response exceeded ${MAX_RESPONSE_BYTES} byte cap.`)
        }
        chunks.push(value)
      }
    }
  } finally {
    reader.releaseLock()
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('Remote A2A endpoint returned invalid JSON.')
  }
  if (hasForbiddenJsonKey(parsed)) {
    throw new Error('Remote A2A response contained forbidden prototype keys.')
  }
  return parsed
}

export function validateRemoteA2aCard(raw: unknown, fallbackUrl: string): PelagoA2aAgentCard {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Remote Agent Card must be a JSON object.')
  }
  const obj = raw as Record<string, unknown>
  const name = cleanBoundedText(obj.name, 120)
  const rawUrl = typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : fallbackUrl
  if (!name) {
    throw new Error('Remote Agent Card is missing a valid `name`.')
  }
  if (CONTROL_CHAR_RE.test(rawUrl) || rawUrl.length > 500) {
    throw new Error('Remote Agent Card contains an invalid `url`.')
  }
  let canonicalUrl: string
  try {
    const parsedUrl = new URL(rawUrl)
    if (
      (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      throw new Error('Invalid scheme or embedded credentials.')
    }
    canonicalUrl = parsedUrl.toString().slice(0, 500)
  } catch {
    throw new Error('Remote Agent Card contains an invalid `url`.')
  }

  const rawSkills = Array.isArray(obj.skills) ? obj.skills.slice(0, 64) : []
  const skills = rawSkills
    .filter((s): s is Record<string, unknown> =>
      Boolean(s && typeof s === 'object' && !Array.isArray(s))
    )
    .map((s) => ({
      id: cleanBoundedText(s.id, 80),
      name: cleanBoundedText(s.name, 120),
      description: cleanBoundedText(s.description, 500),
      ...(Array.isArray(s.tags)
        ? {
            tags: s.tags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => cleanBoundedText(t, 40))
              .filter(Boolean)
              .slice(0, 12)
          }
        : {})
    }))
    .filter((s) => s.id && s.name)

  const caps =
    obj.capabilities && typeof obj.capabilities === 'object'
      ? (obj.capabilities as Record<string, unknown>)
      : {}
  return {
    name,
    description: cleanBoundedText(obj.description, 500),
    url: canonicalUrl,
    version: cleanBoundedText(obj.version, 40) || '0.0.0',
    protocolVersion: cleanBoundedText(obj.protocolVersion, 24) || '0.2',
    capabilities: {
      streaming: caps.streaming === true,
      pushNotifications: caps.pushNotifications === true,
      stateTransitionHistory: caps.stateTransitionHistory === true
    },
    defaultInputModes: Array.isArray(obj.defaultInputModes)
      ? obj.defaultInputModes
          .filter((m): m is string => typeof m === 'string')
          .map((m) => cleanBoundedText(m, 64))
          .filter(Boolean)
          .slice(0, 8)
      : ['text/plain'],
    defaultOutputModes: Array.isArray(obj.defaultOutputModes)
      ? obj.defaultOutputModes
          .filter((m): m is string => typeof m === 'string')
          .map((m) => cleanBoundedText(m, 64))
          .filter(Boolean)
          .slice(0, 8)
      : ['text/plain'],
    skills
  }
}

function sanitizeParts(raw: unknown): PelagoA2aMessagePart[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: PelagoA2aMessagePart[] = []
  for (const item of raw.slice(0, 24)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const part = item as Record<string, unknown>
    if (part.kind === 'text' && typeof part.text === 'string') {
      out.push({ kind: 'text', text: part.text.slice(0, 64_000) })
    } else if (
      part.kind === 'data' &&
      part.data &&
      typeof part.data === 'object' &&
      !Array.isArray(part.data) &&
      !hasForbiddenJsonKey(part.data)
    ) {
      out.push({ kind: 'data', data: part.data as Record<string, unknown> })
    }
  }
  return out
}

/** Validates and bounds a remote `PelagoA2aTask` JSON-RPC result against malformed shapes. */
export function validateRemoteA2aTask(raw: unknown): PelagoA2aTask {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Remote A2A result must be a JSON object.')
  }
  const obj = raw as Record<string, unknown>
  const id = cleanBoundedText(obj.id, 128)
  const statusObj =
    obj.status && typeof obj.status === 'object' && !Array.isArray(obj.status)
      ? (obj.status as Record<string, unknown>)
      : null
  const rawState = typeof statusObj?.state === 'string' ? statusObj.state.trim() : ''
  if (!id || !TASK_STATE_SET.has(rawState)) {
    throw new Error('Remote A2A result missing valid `id` or `status.state`.')
  }
  const rawMsg =
    statusObj?.message && typeof statusObj.message === 'object' && !Array.isArray(statusObj.message)
      ? (statusObj.message as Record<string, unknown>)
      : null
  const message: PelagoA2aMessage | undefined = rawMsg
    ? {
        role: rawMsg.role === 'user' ? 'user' : 'agent',
        parts: sanitizeParts(rawMsg.parts)
      }
    : undefined

  const artifacts: PelagoA2aTaskArtifact[] = []
  if (Array.isArray(obj.artifacts)) {
    for (const rawArt of obj.artifacts.slice(0, 16)) {
      if (!rawArt || typeof rawArt !== 'object' || Array.isArray(rawArt)) {
        continue
      }
      const a = rawArt as Record<string, unknown>
      const artifactId = cleanBoundedText(a.artifactId, 128) || `art_${artifacts.length + 1}`
      artifacts.push({
        artifactId,
        ...(typeof a.name === 'string' ? { name: cleanBoundedText(a.name, 160) } : {}),
        ...(typeof a.description === 'string'
          ? { description: cleanBoundedText(a.description, 500) }
          : {}),
        parts: sanitizeParts(a.parts)
      })
    }
  }

  return {
    id,
    contextId: cleanBoundedText(obj.contextId, 128) || id,
    status: {
      state: rawState as PelagoTaskState,
      timestamp: cleanBoundedText(statusObj?.timestamp, 64) || new Date().toISOString(),
      ...(message ? { message } : {})
    },
    ...(artifacts.length > 0 ? { artifacts } : {})
  }
}
