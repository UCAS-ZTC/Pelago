// Priority-preserving, fence-safe standing instructions trimmer so 8K/16K/32K models never lose SOUL, MEMORY, Charter, or Deliverables.
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import { skillsSectionByName } from './pelago-direct-skills-scan'

type StandingSection = {
  index: number
  heading: string
  body: string
  priority: 1 | 2 | 3
}

const TIER1_HEADING_RE =
  /\b(soul|memory|charter|purpose|mission|identity|role|department|group|deliverable|shared deliverable|organization|hierarchy|command\s+chain|shared\s+instructions)\b|\u7075\u9b42|\u4eba\u683c|\u8bb0\u5fc6|\u5baa\u7ae0|\u7ae0\u7a0b|\u804c\u8d23|\u5171\u4eab\u4ea4\u4ed8|\u7ec4\u7ec7|\u6c47\u62a5|\u5171\u4eab\u6307\u4ee4/i
const TIER3_HEADING_RE = /\b(tools|rules|cli|command|guidelines)\b|\u5de5\u5177\u8bf4\u660e|\u89c4\u5219/i

function classifySectionPriority(heading: string, index: number): 1 | 2 | 3 {
  if (!heading) {
    return index === 0 ? 1 : 2
  }
  if (TIER1_HEADING_RE.test(heading)) {
    return 1
  }
  if (TIER3_HEADING_RE.test(heading)) {
    return 3
  }
  return 2
}

/** Updates fence state accurately: ignores `<<<`/`>>>` inside code fences, resets code fence on `>>>`, ignores single-line inline ```...```. */
function advanceFenceState(
  line: string,
  state: { inCodeFence: boolean; inAngleFence: boolean }
): void {
  const trimmed = line.trim()
  if (state.inCodeFence) {
    if (/^`{3,}\s*$/.test(trimmed)) {
      state.inCodeFence = false
    } else if (state.inAngleFence && trimmed === '>>>') {
      state.inCodeFence = false
      state.inAngleFence = false
    }
    return
  }
  if (trimmed.startsWith('```')) {
    const rest = trimmed.slice(3)
    if (!rest.includes('```')) {
      state.inCodeFence = true
    }
    return
  }
  if (trimmed === '<<<') {
    state.inAngleFence = true
  } else if (trimmed === '>>>') {
    state.inAngleFence = false
  }
}

/** Splits standing instructions into top-level `## ` sections without breaking inside fenced blocks (`<<<` or ```` ``` ````). */
function splitStandingSections(raw: string): StandingSection[] {
  const lines = raw.split('\n')
  const sections: StandingSection[] = []
  let curHeading = ''
  let curLines: string[] = []
  const fence = { inCodeFence: false, inAngleFence: false }

  const flush = () => {
    const body = curLines.join('\n').trim()
    if (!body) {
      return
    }
    const idx = sections.length
    sections.push({
      index: idx,
      heading: curHeading,
      body,
      priority: classifySectionPriority(curHeading, idx)
    })
  }

  for (const line of lines) {
    const wasInFence = fence.inCodeFence || fence.inAngleFence
    advanceFenceState(line, fence)
    if (!wasInFence && !fence.inCodeFence && !fence.inAngleFence && /^##\s+/.test(line)) {
      flush()
      curHeading = line.replace(/^##\s+/, '').trim()
      curLines = [line]
    } else {
      curLines.push(line)
    }
  }
  flush()
  return sections
}

/** Safely truncates one section strictly within `maxBytes` while closing any open fence cleanly. */
function trimSectionFenceSafe(body: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return ''
  }
  if (Buffer.byteLength(body, 'utf8') <= maxBytes) {
    return body
  }
  const suffix = '...(section trimmed to fit context window)'
  const reserve = Buffer.byteLength(`\n\`\`\`\n>>>\n${suffix}`, 'utf8')
  if (maxBytes <= reserve + 32) {
    return clampUtf8TextPrefix(body, maxBytes)
  }
  const clamped = clampUtf8TextPrefix(body, maxBytes - reserve)
  const lastNewline = clamped.lastIndexOf('\n')
  const cleanCut =
    lastNewline > Math.floor(clamped.length * 0.5) ? clamped.slice(0, lastNewline) : clamped
  const fence = { inCodeFence: false, inAngleFence: false }
  for (const line of cleanCut.split('\n')) {
    advanceFenceState(line, fence)
  }
  const closers: string[] = []
  if (fence.inCodeFence) {
    closers.push('```')
  }
  if (fence.inAngleFence) {
    closers.push('>>>')
  }
  const out = `${cleanCut}\n${closers.length > 0 ? `${closers.join('\n')}\n` : ''}${suffix}`
  return Buffer.byteLength(out, 'utf8') <= maxBytes ? out : clampUtf8TextPrefix(out, maxBytes)
}

/**
 * Compacts standing instructions to `maxBytes` while prioritizing Tier 1 (SOUL, MEMORY, Company/Department Charter,
 * Shared Deliverables) over Tier 2 (Roster, Workspaces, Skills) and shedding Tier 3 (verbose CLI Tools/Rules) first.
 */
export function compactStandingInstructionsByPriority(raw: string, maxBytes: number): string {
  const trimmed = raw.trim()
  if (!trimmed || maxBytes <= 0 || Buffer.byteLength(trimmed, 'utf8') <= maxBytes) {
    return maxBytes <= 0 ? '' : trimmed
  }
  const sections = splitStandingSections(trimmed)
  if (sections.length <= 1) {
    return trimSectionFenceSafe(trimmed, maxBytes)
  }

  const orderedByPriority = [...sections].sort((a, b) =>
    a.priority !== b.priority ? a.priority - b.priority : a.index - b.index
  )
  const kept = new Map<number, string>()
  let remaining = maxBytes

  // Skills come first, by name only and with at most a quarter of the room: an employee that does not know of a skill
  // cannot read it, and no other section says so. They get their descriptions back when everything else fits too.
  const skills = sections.flatMap((section) => {
    const byName = skillsSectionByName(section.body, Math.floor(maxBytes / 4))
    return byName ? [{ ...section, byName }] : []
  })[0]
  if (skills) {
    kept.set(skills.index, skills.byName)
    remaining -= Buffer.byteLength(skills.byName, 'utf8') + 2
  }

  // Share Tier 1 budget fairly when multiple Tier 1 sections (e.g. SOUL.md + MEMORY.md) together exceed `maxBytes`.
  const tier1 = orderedByPriority.filter((s) => s.priority === 1)
  const tier1Total = tier1.reduce((sum, s) => sum + Buffer.byteLength(s.body, 'utf8') + 2, 0)
  if (tier1.length > 1 && tier1Total > remaining) {
    const shareCap = Math.max(256, Math.floor((remaining - tier1.length * 2) / tier1.length))
    for (let i = 0; i < tier1.length && remaining >= 128; i += 1) {
      const sec = tier1[i]!
      const leftCount = tier1.length - i
      const fairShare = Math.max(128, Math.floor((remaining - leftCount * 2) / leftCount))
      const budget = Math.max(shareCap, fairShare)
      const secBytes = Buffer.byteLength(sec.body, 'utf8') + 2
      const piece =
        secBytes <= Math.min(budget, remaining)
          ? sec.body
          : trimSectionFenceSafe(sec.body, Math.min(budget, remaining - 2))
      if (piece) {
        kept.set(sec.index, piece)
        remaining -= Buffer.byteLength(piece, 'utf8') + 2
      }
    }
  }

  for (const sec of orderedByPriority) {
    if (kept.has(sec.index)) {
      continue
    }
    if (remaining < 160) {
      break
    }
    const secBytes = Buffer.byteLength(sec.body, 'utf8') + 2
    if (secBytes <= remaining) {
      kept.set(sec.index, sec.body)
      remaining -= secBytes
    } else if (sec.priority <= 2 && remaining >= 256) {
      const trimmedSec = trimSectionFenceSafe(sec.body, remaining - 2)
      kept.set(sec.index, trimmedSec)
      remaining -= Buffer.byteLength(trimmedSec, 'utf8') + 2
    }
  }

  if (skills && Buffer.byteLength(skills.body, 'utf8') <= remaining + Buffer.byteLength(skills.byName, 'utf8')) {
    kept.set(skills.index, skills.body)
  }

  if (kept.size === 0 && orderedByPriority[0]) {
    kept.set(orderedByPriority[0].index, trimSectionFenceSafe(orderedByPriority[0].body, maxBytes))
  }

  return sections
    .filter((s) => kept.has(s.index))
    .map((s) => kept.get(s.index)!)
    .join('\n\n')
}
