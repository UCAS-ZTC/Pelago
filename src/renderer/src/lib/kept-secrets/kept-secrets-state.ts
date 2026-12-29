// Shared kept-secrets state per input scope: remembers replaced codes for Undo and holds failed pastes without loss.
import type { PelagoSecretFind } from '../../../../shared/ztc-bots/pelago-secret-find'
import { findSecretsInAnyLength } from './find-secrets-in-any-length'
import { secretsOf } from './kept-secret-mark'

export type KeptInDraft = { mark: string; ref: string; value: string }
/** A long paste stands as a file, which holds the codes; `raw` is what was pasted. */
export type KeptInLongPaste = { token: string; raw: string; kept: KeptInDraft[] }
export type KeptPasteSelection = { start: number; end: number }

export type KeptSecretsFailure =
  | { at: 'paste'; text: string; selection?: KeptPasteSelection; step?: number }
  | { at: 'send' }

export type KeptSecretsState = {
  kept: readonly KeptInDraft[]
  longPastes: readonly KeptInLongPaste[]
  /** Secrets the owner chose to send as they are. */
  asIs: ReadonlySet<string>
  /** The owner has read the line. */
  dismissed: boolean
  /** Not kept: what waits for the owner's decision. */
  failed: KeptSecretsFailure | null
  /** Keeping right now. */
  busy: boolean
}

const NOTHING: KeptSecretsState = {
  kept: [],
  longPastes: [],
  asIs: new Set(),
  dismissed: false,
  failed: null,
  busy: false
}

const states = new Map<string, KeptSecretsState>()
const listeners = new Set<() => void>()

export function readKeptSecrets(scope: string): KeptSecretsState {
  return states.get(scope) ?? NOTHING
}

export function changeKeptSecrets(scope: string, change: Partial<KeptSecretsState>): void {
  const next = { ...readKeptSecrets(scope), ...change }
  const empty =
    next.kept.length === 0 &&
    next.longPastes.length === 0 &&
    next.asIs.size === 0 &&
    next.failed === null &&
    !next.busy
  if (empty) {
    states.delete(scope)
  } else {
    states.set(scope, next)
  }
  listeners.forEach((listener) => listener())
}

export function subscribeToKeptSecrets(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Forgets the clear text of what no longer stands in the box. */
export function pruneKeptSecrets(scope: string, draft: string): void {
  const state = states.get(scope)
  if (!state || state.busy) {
    return
  }
  const kept = state.kept.filter((entry) => draft.includes(entry.mark))
  const longPastes = state.longPastes.filter((entry) => draft.includes(entry.token))
  const asIs = draft === '' ? NOTHING.asIs : state.asIs
  if (
    kept.length !== state.kept.length ||
    longPastes.length !== state.longPastes.length ||
    asIs.size !== state.asIs.size
  ) {
    changeKeptSecrets(scope, { kept, longPastes, asIs })
  }
}

export function allowSecretsAsIs(
  scope: string,
  text: string,
  find: (source: string) => PelagoSecretFind = findSecretsInAnyLength
): void {
  const values = secretsOf(find(text)).map((secret) => secret.value)
  changeKeptSecrets(scope, {
    failed: null,
    asIs: new Set([...readKeptSecrets(scope).asIs, ...values])
  })
}

export function replaceKeptMarksWithValues(text: string, kept: readonly KeptInDraft[]): string {
  let next = text
  for (const { mark, value } of kept) {
    if (mark && next.includes(mark)) {
      next = next.split(mark).join(value)
    }
  }
  return next
}

export function insertTextAtSelection(
  current: string,
  text: string,
  selection?: KeptPasteSelection
): { next: string; caret: number } {
  const rawStart = selection?.start ?? current.length
  const rawEnd = selection?.end ?? rawStart
  const start = Math.max(0, Math.min(rawStart, current.length))
  const end = Math.max(start, Math.min(rawEnd, current.length))
  return {
    next: `${current.slice(0, start)}${text}${current.slice(end)}`,
    caret: start + text.length
  }
}

export function clearKeptSecretsScope(scope: string): void {
  if (states.delete(scope)) {
    listeners.forEach((listener) => listener())
  }
}

export function resetKeptSecretsForTests(): void {
  states.clear()
}
