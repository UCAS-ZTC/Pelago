// Builds compact <=600-char `<referenced_objects>` pointer-card context blocks for Pelago turns.
import type { PelagoResolvedReference } from '../../shared/references/pelago-reference-contracts'
import { extractPelagoInlineReferences } from '../../shared/references/pelago-reference-uri'
import type {
  PelagoReferenceAccessContext,
  PelagoReferenceRegistry
} from './pelago-reference-registry'

export const MAX_CURRENT_TURN_REF_CARDS = 16
export const MAX_EARLIER_TURN_REF_CARDS = 12

export type PelagoTurnReferenceMessage = {
  readonly role: 'user' | 'assistant'
  readonly text: string
}

export type PlannedPelagoReferences = {
  readonly current: readonly { uri: string; label: string }[]
  readonly earlier: readonly { uri: string; label: string }[]
}

/** Extracts current-turn and earlier-turn `pelago://` references in order without duplicates. */
export function planTurnReferences(
  messages: readonly PelagoTurnReferenceMessage[]
): PlannedPelagoReferences {
  let lastUserIdx = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') {
      lastUserIdx = i
      break
    }
  }
  const current = new Map<string, string>()
  if (lastUserIdx >= 0) {
    for (const token of extractPelagoInlineReferences(messages[lastUserIdx]?.text)) {
      if (!current.has(token.ref.uri)) {
        current.set(token.ref.uri, token.label)
      }
    }
  }
  const earlier = new Map<string, string>()
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (i === lastUserIdx) {
      continue
    }
    const msg = messages[i]
    if (!msg) {
      continue
    }
    for (const token of extractPelagoInlineReferences(msg.text)) {
      if (current.has(token.ref.uri) || earlier.has(token.ref.uri)) {
        continue
      }
      earlier.set(token.ref.uri, token.label)
      if (earlier.size >= MAX_EARLIER_TURN_REF_CARDS) {
        break
      }
    }
    if (earlier.size >= MAX_EARLIER_TURN_REF_CARDS) {
      break
    }
  }
  return {
    current: [...current.entries()]
      .slice(0, MAX_CURRENT_TURN_REF_CARDS)
      .map(([uri, label]) => ({ uri, label })),
    earlier: [...earlier.entries()].map(([uri, label]) => ({ uri, label }))
  }
}

const POINTER_USAGE_HINT =
  'Referenced Pelago entities appear below as compact pointer cards (<=600 chars each). Never guess missing details: call resolve_reference(uri, full=true) only when you need the full body.'

/**
 * Resolves mentioned `pelago://` entities into compact pointer cards (`<= 600` chars each).
 * Returns `''` when no references exist in the turn so ordinary prompts remain untouched.
 */
export async function buildPelagoReferencedObjectsContext(input: {
  registry: PelagoReferenceRegistry
  messages: readonly PelagoTurnReferenceMessage[]
  ctx: PelagoReferenceAccessContext
}): Promise<{ block: string; resolved: PelagoResolvedReference[] }> {
  const plan = planTurnReferences(input.messages)
  if (plan.current.length === 0 && plan.earlier.length === 0) {
    return { block: '', resolved: [] }
  }
  const [currentResolved, earlierResolved] = await Promise.all([
    Promise.all(
      plan.current.map((item) =>
        input.registry.resolve(item.uri, { full: false, label: item.label }, input.ctx)
      )
    ),
    Promise.all(
      plan.earlier.map((item) =>
        input.registry.resolve(item.uri, { full: false, label: item.label }, input.ctx)
      )
    )
  ])
  const allResolved: PelagoResolvedReference[] = []
  const sections: string[] = ['<referenced_objects>', POINTER_USAGE_HINT]
  const currentCards = currentResolved.filter((r): r is PelagoResolvedReference => Boolean(r))
  if (currentCards.length > 0) {
    sections.push('\nReferenced in current message:')
    for (const card of currentCards) {
      allResolved.push(card)
      sections.push(card.pointerCard)
    }
  }
  const earlierCards = earlierResolved.filter((r): r is PelagoResolvedReference => Boolean(r))
  if (earlierCards.length > 0) {
    sections.push('\nReferenced earlier in thread:')
    for (const card of earlierCards) {
      allResolved.push(card)
      sections.push(card.pointerCard)
    }
  }
  sections.push('</referenced_objects>')
  return { block: sections.join('\n'), resolved: allResolved }
}
