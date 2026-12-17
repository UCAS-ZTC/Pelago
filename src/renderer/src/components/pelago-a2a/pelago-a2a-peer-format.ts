// Human-readable formatter for A2A peer Ping health probes and Test Run task outputs (status parts + artifacts).
import type {
  PelagoA2aMessagePart,
  PelagoA2aPeerConfig,
  PelagoA2aTask
} from '../../../../shared/pelago-a2a/pelago-a2a-contract'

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

export function formatA2aPingSummary(peer: PelagoA2aPeerConfig, latencyMs: number): string {
  const card = peer.cachedCard
  const skillCount = card?.skills.length ?? 0
  const streamingLabel = card?.capabilities.streaming ? 'SSE streaming' : 'JSON-RPC'
  return `Online · ${latencyMs}ms · ${skillCount} skill(s) · ${streamingLabel} (0-cost Agent Card check)`
}

/** Formats both `task.status.message.parts` and `task.artifacts` so test runs display full deliverables. */
export function formatA2aTaskResultSummary(task: PelagoA2aTask): string {
  const sections: string[] = []
  const msgLines = renderParts(task.status.message?.parts)
  if (msgLines.length > 0) {
    sections.push(msgLines.join('\n'))
  }
  if (task.artifacts && task.artifacts.length > 0) {
    for (const art of task.artifacts) {
      const heading = `[Artifact: ${art.name || art.artifactId}]`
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
  return sections.length > 0 ? sections.join('\n\n') : JSON.stringify(task.status)
}
