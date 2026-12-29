// What the message box knows about secrets taken out of its text. It lives beside the draft, not in the view: a chat
// put away and opened again still offers the way back, and a text that could not be put in is not lost.
export type KeptInDraft = { mark: string; ref: string; value: string }
/** A long paste stands as a file, which holds the codes; `raw` is what was pasted. */
export type KeptInLongPaste = { token: string; raw: string; kept: KeptInDraft[] }

export type KeptSecretsState = {
  kept: readonly KeptInDraft[]
  longPastes: readonly KeptInLongPaste[]
  /** Secrets the owner chose to send as they are. */
  asIs: ReadonlySet<string>
  /** The owner has read the line. */
  dismissed: boolean
  /** Not kept: what waits for the owner's decision. */
  failed: { at: 'paste'; text: string } | { at: 'send' } | null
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

export function resetKeptSecretsForTests(): void {
  states.clear()
}
