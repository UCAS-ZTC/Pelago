// Pure card filtering and live drill-down reconciliation for Pelago Home.
import {
  isQuietHeartbeatText,
  isQuietScheduledBriefing
} from '../../../../shared/ztc-bots/pelago-attention-triage'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'

/** True when an unpinned briefing card only carries routine HEARTBEAT_OK / silent-patrol noise. */
export function isQuietHeartbeatBriefingCard(card: ZtcCardRecord): boolean {
  if (card.pinned) {
    return false
  }
  if (card.blocks.length === 0) {
    return isQuietHeartbeatText(card.subtitle ?? card.title)
  }
  const markdownBlocks = card.blocks.filter(
    (block): block is Extract<ZtcCardRecord['blocks'][number], { type: 'markdown' }> =>
      block.type === 'markdown'
  )
  if (markdownBlocks.length === 0 || markdownBlocks.length !== card.blocks.length) {
    return false
  }
  const hasNonEmptyBody = markdownBlocks.some((block) => block.content.trim().length > 0)
  return hasNonEmptyBody && markdownBlocks.every((block) => isQuietScheduledBriefing(block.content))
}

export function filterPelagoCards(
  cards: readonly ZtcCardRecord[],
  ownerFilter: string,
  tagFilter: string | null,
  search: string
): ZtcCardRecord[] {
  const q = search.trim().toLowerCase()
  return cards.filter((card) => {
    if (!q && !tagFilter && isQuietHeartbeatBriefingCard(card)) {
      return false
    }
    if (ownerFilter !== 'all' && card.ownerBotId !== ownerFilter) {
      return false
    }
    if (tagFilter && !card.tags.includes(tagFilter)) {
      return false
    }
    if (!q) {
      return true
    }
    return (
      card.title.toLowerCase().includes(q) ||
      (card.subtitle ?? '').toLowerCase().includes(q) ||
      card.cardId.toLowerCase().includes(q) ||
      card.tags.some((tag) => tag.toLowerCase().includes(q))
    )
  })
}

export function resolveLivePelagoDrillDown(
  activeDrillDown: ActiveDrillDown | null,
  cards: readonly ZtcCardRecord[]
): ActiveDrillDown | null {
  if (!activeDrillDown) {
    return null
  }
  if (
    activeDrillDown.card.cardId === 'live-tasks' ||
    activeDrillDown.card.cardId === 'pelago-system-pulse'
  ) {
    return activeDrillDown
  }
  const matching = cards.find(
    (entry) =>
      entry.ownerBotId === activeDrillDown.card.ownerBotId &&
      entry.cardId === activeDrillDown.card.cardId
  )
  return matching ? { card: matching, drillDown: activeDrillDown.drillDown } : null
}

// Tags Pelago itself writes on cards to find and group them. They say nothing to the reader.
const INTERNAL_CARD_TAGS: ReadonlySet<string> = new Set([
  'a2a',
  'ai-briefing',
  'alert',
  'audit',
  'blueprint',
  'briefing',
  'code-review',
  'daily',
  'delegation',
  'demo',
  'digest',
  'directive',
  'editorial',
  'engineering',
  'escalation',
  'eval',
  'grounded',
  'heterogeneous-review',
  'hierarchy',
  'indie-studio',
  'live',
  'metrics',
  'playbook-sample',
  'race',
  'research',
  'research-lab',
  'risk',
  'solo-media',
  'sop',
  'webhook',
  'weekly',
  'zero-token'
])

/** The tags worth showing: those a person or an employee gave the card. */
export function readerCardTags(tags: readonly string[]): string[] {
  return tags.filter((tag) => !INTERNAL_CARD_TAGS.has(tag))
}
