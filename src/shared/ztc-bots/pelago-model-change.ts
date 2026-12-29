// An employee's default model before and after a change, as its dry run and its approval sheet show it.
import { tuiAgentDisplayName } from '../agent-launch/catalog/tui-agent-display-names'

export type PelagoModelSetup = {
  agent: string
  /** The Model Routing Center provider, when the model comes through one. */
  providerId?: string
  model?: string
  tier?: string
  effort?: string
}

export type PelagoModelChange = {
  before: PelagoModelSetup
  after: PelagoModelSetup
  /** `formatPelagoModelChange` in English, for the CLI and the request's summary. */
  summary: string
}

export type PelagoModelChangeWords = {
  noModel: string
  notSet: string
  tier: (tier: string) => string
  effort: (level: string) => string
}

const ENGLISH: PelagoModelChangeWords = {
  noModel: 'no model chosen',
  notSet: 'not set',
  tier: (tier) => tier,
  effort: (level) => `effort ${level}`
}

/** Tier and effort are named only when they change. */
export function formatPelagoModelChange(
  { before, after }: Pick<PelagoModelChange, 'before' | 'after'>,
  words: PelagoModelChangeWords = ENGLISH
): string {
  const tierChanges = before.tier !== after.tier
  const effortChanges = before.effort !== after.effort
  const side = (setup: PelagoModelSetup): string => {
    const details = [
      ...(tierChanges && setup.tier ? [words.tier(setup.tier)] : []),
      ...(effortChanges ? [words.effort(setup.effort ?? words.notSet)] : [])
    ]
    const name = [
      tuiAgentDisplayName(setup.agent) ?? setup.agent,
      ...(setup.providerId ? [setup.providerId] : []),
      setup.model ?? words.noModel
    ].join(' / ')
    return details.length > 0 ? `${name} (${details.join(', ')})` : name
  }
  return `${side(before)} -> ${side(after)}`
}

function readSetup(raw: unknown): PelagoModelSetup | null {
  if (!raw || typeof raw !== 'object' || !('agent' in raw) || typeof raw.agent !== 'string') {
    return null
  }
  const { agent } = raw
  const optional = Object.fromEntries(
    Object.entries(raw).filter(
      ([key, value]) =>
        ['providerId', 'model', 'tier', 'effort'].includes(key) && typeof value === 'string' && value
    )
  )
  return { ...optional, agent }
}

/** A stored request's change; null when it has none or an unknown shape. */
export function readPelagoModelChange(
  raw: unknown
): Pick<PelagoModelChange, 'before' | 'after'> | null {
  if (!raw || typeof raw !== 'object' || !('before' in raw) || !('after' in raw)) {
    return null
  }
  const before = readSetup(raw.before)
  const after = readSetup(raw.after)
  return before && after ? { before, after } : null
}
