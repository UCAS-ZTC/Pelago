// Human-readable localized formatters for A2A peer Ping health probes, task states, deliverables, and error banners.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoA2aMessagePart,
  PelagoA2aPeerConfig,
  PelagoA2aTask
} from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoTaskState } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

function renderParts(parts: readonly PelagoA2aMessagePart[] | undefined): string[] {
  if (!parts || parts.length === 0) {
    return []
  }
  const lines: string[] = []
  for (const part of parts) {
    if (part.kind === 'text' && part.text.trim()) {
      lines.push(part.text.trim())
    } else if (part.kind === 'data') {
      lines.push(JSON.stringify(part.data))
    }
  }
  return lines
}

export function labelA2aTaskState(state: PelagoTaskState, t: Translate): string {
  switch (state) {
    case 'submitted':
      return t('pelago.a2a.taskState.submitted', 'Submitted')
    case 'working':
      return t('pelago.a2a.taskState.working', 'Working')
    case 'input-required':
      return t('pelago.a2a.taskState.inputRequired', 'Input Required')
    case 'completed':
      return t('pelago.a2a.taskState.completed', 'Completed')
    case 'failed':
      return t('pelago.a2a.taskState.failed', 'Failed')
    case 'canceled':
      return t('pelago.a2a.taskState.canceled', 'Canceled')
  }
}

export function formatA2aErrorMessage(
  rawError: string | null | undefined,
  t: Translate
): { message: string; detail: string | null } {
  const raw = rawError?.trim() ?? ''
  if (!raw) {
    return { message: t('pelago.a2a.opFailed', 'A2A action failed.'), detail: null }
  }
  const lower = raw.toLowerCase()
  let mapped: string | null = null
  if (/\b401\b/.test(lower) || lower.includes('unauthorized') || lower.includes('invalid bearer')) {
    mapped = t(
      'pelago.a2a.error.unauthorized',
      'Authentication failed (HTTP 401). Check the peer Bearer token.'
    )
  } else if (/\b403\b/.test(lower) || lower.includes('forbidden')) {
    mapped = t(
      'pelago.a2a.error.forbidden',
      'Access denied (HTTP 403). Verify this token is allowed to invoke the requested skill.'
    )
  } else if (/\b404\b/.test(lower) || lower.includes('not found')) {
    mapped = t(
      'pelago.a2a.error.notFound',
      'Agent Card or A2A endpoint not found (HTTP 404). Check the peer URL.'
    )
  } else if (
    lower.includes('allow private network') ||
    lower.includes('loopback') ||
    lower.includes('private network')
  ) {
    mapped = t(
      'pelago.a2a.error.privateNetworkBlocked',
      'Loopback or LAN host is blocked by default. Enable "Allow LAN / Loopback" on this peer.'
    )
  } else if (
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    lower.includes('aborted')
  ) {
    mapped = t('pelago.a2a.error.timeout', 'Request to the remote A2A peer timed out.')
  } else if (lower.includes('eaddrinuse') || lower.includes('address already in use')) {
    mapped = t(
      'pelago.a2a.error.portInUse',
      'The selected port is already in use by another process.'
    )
  } else if (
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('ehostunreach') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('unreachable')
  ) {
    mapped = t(
      'pelago.a2a.error.unreachable',
      'Could not reach the remote A2A peer. Verify the server is running and reachable.'
    )
  } else if (lower.includes('invalid json') || lower.includes('agent card')) {
    mapped = t(
      'pelago.a2a.error.invalidCard',
      'The remote URL did not return a valid A2A Agent Card.'
    )
  }

  if (mapped) {
    return { message: mapped, detail: mapped === raw ? null : raw }
  }
  return { message: raw, detail: null }
}

export function formatA2aPingSummary(
  peer: PelagoA2aPeerConfig,
  latencyMs: number,
  t?: Translate
): string {
  const card = peer.cachedCard
  const skillCount = card?.skills.length ?? 0
  if (!t) {
    const streamingLabel = card?.capabilities.streaming ? 'SSE streaming' : 'JSON-RPC'
    return `Online · ${latencyMs}ms · ${skillCount} skill(s) · ${streamingLabel} (0-cost Agent Card check)`
  }
  const transport = card?.capabilities.streaming
    ? t('pelago.a2a.transportSse', 'SSE streaming')
    : t('pelago.a2a.transportJsonRpc', 'JSON-RPC')
  return t(
    'pelago.a2a.pingSummary',
    'Online · {{ms}}ms · {{skills}} skill(s) · {{transport}} (0-cost Agent Card check)',
    { ms: latencyMs, skills: skillCount, transport }
  )
}

/** Formats both `task.status.message.parts` and `task.artifacts` so test runs display full deliverables. */
export function formatA2aTaskResultSummary(task: PelagoA2aTask, t?: Translate): string {
  const sections: string[] = []
  const msgLines = renderParts(task.status.message?.parts)
  if (msgLines.length > 0) {
    sections.push(msgLines.join('\n'))
  }
  if (task.artifacts && task.artifacts.length > 0) {
    for (const art of task.artifacts) {
      const name = art.name || art.artifactId
      const heading = t
        ? t('pelago.a2a.artifactHeading', '[Artifact: {{name}}]', { name })
        : `[Artifact: ${name}]`
      const artLines = renderParts(art.parts)
      if (artLines.length > 0) {
        sections.push(`${heading}\n${artLines.join('\n')}`)
      } else if (art.description) {
        sections.push(`${heading} ${art.description}`)
      } else {
        sections.push(heading)
      }
    }
  }
  if (sections.length > 0) {
    return sections.join('\n\n')
  }
  const tr = t ?? translate
  return tr('pelago.a2a.taskStatusOnly', 'Status: {{state}} (no text payload returned).', {
    state: labelA2aTaskState(task.status.state, tr)
  })
}
