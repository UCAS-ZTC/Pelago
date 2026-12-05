import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  agentModelCatalogEntry,
  type AgentModelCatalogEntry,
  type AgentModelCatalogListing
} from './agent-model-catalog-entry'

function markListingEmptyEffortsUnknown(
  listing: AgentModelCatalogListing | null
): AgentModelCatalogListing | null {
  if (!listing) {
    return null
  }
  let changed = false
  const models = listing.models.map((model) => {
    if (model.efforts.length === 0 && model.effortsKnown !== false) {
      changed = true
      return { ...model, effortsKnown: false as const }
    }
    return model
  })
  return changed ? { ...listing, models } : listing
}

/**
 * When a provider's config file changes (e.g. adding reasoning effort variants to opencode.jsonc),
 * mark cached models with empty efforts as `effortsKnown: false` so stale empty menus cannot
 * suppress re-probing or hide the effort picker.
 */
export function ztcMarkEmptyEffortsUnknownOnConfigChange(
  entries: Map<string, AgentModelCatalogEntry>,
  fingerprint: string
): void {
  const entry = entries.get(fingerprint)
  if (!entry) {
    return
  }
  const discovered = markListingEmptyEffortsUnknown(entry.discovered)
  const live = markListingEmptyEffortsUnknown(entry.live)
  if (discovered === entry.discovered && live === entry.live) {
    return
  }
  const updated = agentModelCatalogEntry(
    entry.agent,
    entry.fingerprint,
    discovered,
    live,
    entry.configured
  )
  if (updated) {
    entries.set(fingerprint, entry.seen ? { ...updated, seen: entry.seen } : updated)
  }
}

/**
 * For model-specific effort menus, do not let an older empty `efforts: []` entry clear
 * `effortsKnown: false` on a newer listing; only reuse an older entry when it actually has efforts.
 */
export function ztcResolveModelSpecificEfforts(
  model: AgentSessionModelOption,
  olderModel: AgentSessionModelOption | undefined
): AgentSessionModelOption {
  if (model.effortsKnown === false && olderModel && olderModel.efforts.length > 0) {
    return olderModel
  }
  return model
}
