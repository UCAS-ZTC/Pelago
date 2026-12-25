// Encrypted per-scope active inline fact-edit manifest (hashed IDB key, zero plaintext metadata).
import {
  draftScopeKey,
  factEditScopedDrafts,
  type ScopedDraftPayload
} from '@/lib/drafts/encrypted-scoped-drafts'

const MANIFEST_SENTINEL = '__active__'
const MAX_MANIFEST_ENTRIES = 50

function manifestParts(scopeTargetKey: string, folder: string): readonly string[] {
  return [scopeTargetKey, folder, MANIFEST_SENTINEL]
}

export function parseFactEditManifest(payload: ScopedDraftPayload | undefined): string[] {
  if (!payload) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(payload.text)
    if (!Array.isArray(parsed)) {
      return []
    }
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of parsed) {
      if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
        seen.add(item)
        out.push(item)
        if (out.length >= MAX_MANIFEST_ENTRIES) {
          break
        }
      }
    }
    return out
  } catch {
    return []
  }
}

export async function restoreFactEditManifest(
  scopeTargetKey: string,
  folder: string
): Promise<string[]> {
  const parts = manifestParts(scopeTargetKey, folder)
  const key = draftScopeKey(parts)
  const payload = await factEditScopedDrafts.restore(key, { scopeParts: parts })
  return parseFactEditManifest(payload)
}

export function registerActiveFactEdit(
  scopeTargetKey: string,
  folder: string,
  originalFactText: string
): void {
  if (!originalFactText) {
    return
  }
  const parts = manifestParts(scopeTargetKey, folder)
  const key = draftScopeKey(parts)
  const current = parseFactEditManifest(factEditScopedDrafts.get(key))
  if (current.includes(originalFactText)) {
    return
  }
  const next = [originalFactText, ...current].slice(0, MAX_MANIFEST_ENTRIES)
  factEditScopedDrafts.set(
    key,
    {
      text: JSON.stringify(next),
      baselineSignature: MANIFEST_SENTINEL,
      savedAt: Date.now()
    },
    parts
  )
}

export function unregisterActiveFactEdit(
  scopeTargetKey: string,
  folder: string,
  originalFactText: string
): void {
  const parts = manifestParts(scopeTargetKey, folder)
  const key = draftScopeKey(parts)
  const current = parseFactEditManifest(factEditScopedDrafts.get(key))
  if (!current.includes(originalFactText)) {
    return
  }
  const next = current.filter((item) => item !== originalFactText)
  if (next.length === 0) {
    factEditScopedDrafts.delete(key, parts)
    return
  }
  factEditScopedDrafts.set(
    key,
    {
      text: JSON.stringify(next),
      baselineSignature: MANIFEST_SENTINEL,
      savedAt: Date.now()
    },
    parts
  )
}
