// Pure L0 Founder display-name resolution: custom ownerLabel -> signed-in account name -> preset default.
import { PELAGO_OWNER_LABEL_MAX_LENGTH } from './pelago-org-terminology'

export type PelagoFounderLabelSource = 'custom' | 'account' | 'default'

export type PelagoAccountIdentityLike = {
  displayName?: string | null
  email?: string | null
}

/** Strips control characters and clamps cleanly to `maxCodeUnits` without splitting UTF-16 surrogate pairs. */
export function sanitizeFounderLabel(
  value: string | null | undefined,
  maxCodeUnits = PELAGO_OWNER_LABEL_MAX_LENGTH
): string | null {
  if (!value) {
    return null
  }
  const cleaned = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim()
  if (!cleaned) {
    return null
  }
  if (cleaned.length <= maxCodeUnits) {
    return cleaned
  }
  let out = ''
  for (const ch of cleaned) {
    if (out.length + ch.length > maxCodeUnits) {
      break
    }
    out += ch
  }
  return out.trim() || null
}

export function deriveAccountOwnerLabel(account?: PelagoAccountIdentityLike | null): string | null {
  const display = sanitizeFounderLabel(account?.displayName)
  if (display) {
    return display
  }
  const email = account?.email?.trim()
  if (email) {
    const at = email.indexOf('@')
    if (at > 0) {
      return sanitizeFounderLabel(email.slice(0, at))
    }
  }
  return null
}

export function resolveFounderDisplayName(input: {
  rawOwnerLabel?: string | null
  account?: PelagoAccountIdentityLike | null
  presetDefaultOwnerLabel: string
}): { label: string; source: PelagoFounderLabelSource } {
  const custom = sanitizeFounderLabel(input.rawOwnerLabel)
  if (custom) {
    return { label: custom, source: 'custom' }
  }
  const fromAccount = deriveAccountOwnerLabel(input.account)
  if (fromAccount) {
    return { label: fromAccount, source: 'account' }
  }
  return { label: input.presetDefaultOwnerLabel, source: 'default' }
}
