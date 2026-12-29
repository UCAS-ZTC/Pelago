// Every value of an entry that must never be seen outside the vault.
import type { PelagoCredentialVaultSecretFields } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { privateKeyLines } from './pelago-credential-vault-computer'

export function collectEntrySecretValues(
  entry: PelagoCredentialVaultSecretFields,
  minLength = 6
): string[] {
  const out = new Set<string>()
  for (const candidate of [entry.secretValue, entry.secondarySecret, entry.recoveryNotes]) {
    const trimmed = candidate?.trim() ?? ''
    if (trimmed.length >= minLength) {
      out.add(trimmed)
    }
    for (const line of privateKeyLines(trimmed)) {
      out.add(line)
    }
  }
  if (entry.recoveryNotes) {
    for (const line of entry.recoveryNotes.split(/[\r\n]+/)) {
      const trimmed = line.trim()
      if (trimmed.length >= Math.max(minLength, 8)) {
        out.add(trimmed)
      }
    }
  }
  return [...out]
}
