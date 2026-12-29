// Takes passwords and keys out of what goes to an employee, before it goes: a paste is changed on its way into the box,
// typed text when it is sent. The message is built only after that, so nothing that was sent is ever changed.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { canKeepSecrets, dropKeptSecrets, keepSecrets } from '@/lib/kept-secrets/keep-secrets-client'
import {
  keptSecretMark,
  keptSecretWord,
  secretsOf,
  textWithoutSecrets,
  type FoundSecret
} from '@/lib/kept-secrets/kept-secret-mark'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { findSecretsInAnyLength as findSecrets } from '@/lib/kept-secrets/find-secrets-in-any-length'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import type { NativeChatComposerSendIntent } from '../composer/submit/native-chat-composer-send-intent'
import { insertNativeChatComposerDraftText } from '../drafts/native-chat-composer-draft-insertion'
import { readNativeChatDraftCache } from '../drafts/native-chat-draft-views'
import { nativeChatKeptSecretsNotice } from './native-chat-kept-secrets-notice'
import {
  changeKeptSecrets,
  pruneKeptSecrets,
  readKeptSecrets,
  subscribeToKeptSecrets,
  type KeptInDraft
} from './native-chat-kept-secrets-state'
import { pastedTextTokens, putCodesIn, putSecretsBack } from './native-chat-kept-secrets-text'

type Insert = (text: string) => boolean
type Send = (intent?: NativeChatComposerSendIntent) => void
type Held = { scopeKey: string; intent?: NativeChatComposerSendIntent }

export type NativeChatKeptSecrets = {
  /** Puts a paste into the box, its secrets replaced by codes. */
  insertPaste: (text: string, insert: Insert) => boolean
  notice: NativeChatComposerNotice | null
  /** Sends once nothing secret stands in the box. */
  guard: (send: Send, intent?: NativeChatComposerSendIntent) => void
  /** A send that waited and may go on, if the box still holds `text`. */
  ready: (Held & { text: string }) | null
  clearReady: () => void
}

function allowAsIs(scopeKey: string, text: string): void {
  const values = secretsOf(findSecrets(text)).map((secret) => secret.value)
  changeKeptSecrets(scopeKey, {
    failed: null,
    asIs: new Set([...readKeptSecrets(scopeKey).asIs, ...values])
  })
}

export function useNativeChatKeptSecrets(args: {
  scopeKey: string
  enabled: boolean
  draft: string
  textareaRef: React.RefObject<NativeChatComposerInput | null>
}): NativeChatKeptSecrets {
  const { scopeKey, enabled, draft, textareaRef } = args
  const t = useTranslate()
  const state = useSyncExternalStore(subscribeToKeptSecrets, () => readKeptSecrets(scopeKey))
  const [waiting, setWaiting] = useState<Held | null>(null)
  const [ready, setReady] = useState<NativeChatKeptSecrets['ready']>(null)
  const refused = useRef<NativeChatComposerSendIntent | undefined>(undefined)
  const lastInsert = useRef<Insert>(() => false)
  const shownScope = useRef<string | null>(null)
  useEffect(() => {
    shownScope.current = scopeKey
    return () => {
      shownScope.current = null
    }
  }, [scopeKey])
  useEffect(() => pruneKeptSecrets(scopeKey, draft), [scopeKey, draft, state])

  /** Null where this computer keeps nothing encrypted: the text then goes as it always did. */
  const keep = useCallback(
    async (secrets: readonly FoundSecret[], hosts: readonly string[]) => {
      if (!(await canKeepSecrets())) {
        return null
      }
      const refs = await keepSecrets(secrets, hosts)
      return new Map<string, KeptInDraft>(
        secrets.map(({ kind, value }) => {
          const ref = refs.get(value) ?? ''
          return [value, { mark: keptSecretMark(keptSecretWord(kind, t), ref), ref, value }]
        })
      )
    },
    [t]
  )

  const place = useCallback(
    (text: string, insert: Insert): void => {
      // The box may show another chat by now, or be gone; the draft of this chat still takes it.
      if (shownScope.current !== scopeKey || !insert(text)) {
        insertNativeChatComposerDraftText(scopeKey, text, { paste: true })
      }
    },
    [scopeKey]
  )

  const insertPaste = useCallback(
    (text: string, insert: Insert): boolean => {
      lastInsert.current = insert
      if (!enabled) {
        return insert(text)
      }
      const found = findSecrets(text)
      const secrets = secretsOf(found, readKeptSecrets(scopeKey).asIs)
      if (secrets.length === 0) {
        return insert(text)
      }
      changeKeptSecrets(scopeKey, { busy: true, failed: null })
      void keep(secrets, found.hosts).then(
        (marks) => {
          if (!marks) {
            changeKeptSecrets(scopeKey, { busy: false })
            allowAsIs(scopeKey, text)
            place(text, insert)
            return
          }
          const before = new Set(pastedTextTokens(readNativeChatDraftCache(scopeKey)))
          place(textWithoutSecrets(found, ({ value }) => marks.get(value)?.mark), insert)
          const token = pastedTextTokens(readNativeChatDraftCache(scopeKey)).find(
            (entry) => !before.has(entry)
          )
          const now = readKeptSecrets(scopeKey)
          const kept = [...marks.values()]
          changeKeptSecrets(scopeKey, {
            busy: false,
            dismissed: false,
            ...(token
              ? { longPastes: [...now.longPastes, { token, raw: text, kept }] }
              : { kept: [...now.kept, ...kept] })
          })
        },
        () => changeKeptSecrets(scopeKey, { busy: false, failed: { at: 'paste', text } })
      )
      return true
    },
    [enabled, keep, place, scopeKey]
  )

  const undo = useCallback((): void => {
    const input = textareaRef.current
    const now = readKeptSecrets(scopeKey)
    if (!input || input.disabled || now.busy) {
      return
    }
    const all = [...now.kept, ...now.longPastes.flatMap((entry) => entry.kept)]
    // First, so that what is put back is not taken for a new secret.
    changeKeptSecrets(scopeKey, {
      kept: [],
      longPastes: [],
      asIs: new Set([...now.asIs, ...all.map((entry) => entry.value)])
    })
    putSecretsBack(input, now, lastInsert.current)
    dropKeptSecrets(all.map((entry) => entry.ref))
    input.focus()
  }, [scopeKey, textareaRef])

  const guard = useCallback<NativeChatKeptSecrets['guard']>(
    (send, intent) => {
      const now = readKeptSecrets(scopeKey)
      if (enabled && now.busy) {
        setWaiting({ scopeKey, intent })
        return
      }
      if (enabled && now.failed?.at === 'paste') {
        return
      }
      const found = enabled ? findSecrets(draft) : null
      const secrets = found ? secretsOf(found, now.asIs) : []
      if (!found || secrets.length === 0) {
        if (now.failed) {
          changeKeptSecrets(scopeKey, { failed: null })
        }
        send(intent)
        return
      }
      setWaiting({ scopeKey, intent })
      changeKeptSecrets(scopeKey, { busy: true, failed: null })
      const fail = (): void => {
        setWaiting(null)
        refused.current = intent
        changeKeptSecrets(scopeKey, { busy: false, failed: { at: 'send' } })
      }
      void keep(secrets, found.hosts).then((marks) => {
        if (!marks) {
          changeKeptSecrets(scopeKey, { busy: false })
          allowAsIs(scopeKey, draft)
          return
        }
        const kept = [...marks.values()]
        const input = shownScope.current === scopeKey ? textareaRef.current : null
        const { asIs, kept: earlier } = readKeptSecrets(scopeKey)
        if (!input || !putCodesIn(input, marks, asIs)) {
          dropKeptSecrets(kept.map((entry) => entry.ref))
          fail()
          return
        }
        changeKeptSecrets(scopeKey, {
          busy: false,
          dismissed: false,
          kept: [...earlier, ...kept]
        })
      }, fail)
    },
    [draft, enabled, keep, scopeKey, textareaRef]
  )

  // Once the keeping is over, the waiting send goes on with what stands in the box now.
  const { busy } = state
  useEffect(() => {
    if (waiting && (!busy || waiting.scopeKey !== scopeKey)) {
      setWaiting(null)
      if (waiting.scopeKey === scopeKey) {
        setReady({ ...waiting, text: readNativeChatDraftCache(scopeKey) })
      }
    }
  }, [busy, scopeKey, waiting])
  const clearReady = useCallback(() => setReady(null), [])

  const undoLatest = useLatestHandler(undo)
  const pasteAgain = useLatestHandler((text: string, asIs: boolean) => {
    if (asIs) {
      allowAsIs(scopeKey, text)
      place(text, lastInsert.current)
    } else {
      insertPaste(text, lastInsert.current)
    }
  })
  const sendAgain = useLatestHandler((asIs: boolean) => {
    const text = readNativeChatDraftCache(scopeKey)
    changeKeptSecrets(scopeKey, { failed: null })
    if (asIs) {
      allowAsIs(scopeKey, text)
    }
    setReady({ scopeKey, text, intent: refused.current })
  })
  const notice = useMemo(
    () =>
      nativeChatKeptSecretsNotice(state, t, {
        undo: undoLatest,
        dismiss: () => changeKeptSecrets(scopeKey, { dismissed: true, failed: null }),
        pasteAgain,
        sendAgain
      }),
    [pasteAgain, scopeKey, sendAgain, state, t, undoLatest]
  )
  return { insertPaste, notice, guard, ready, clearReady }
}

/** Sending, or saving the edit of a queued message, held until nothing secret stands in the box. */
export function useNativeChatGuardedSend<Edit extends { save: () => void }>(
  secrets: NativeChatKeptSecrets,
  scopeKey: string,
  draft: string,
  sendMessage: Send,
  editSession: Edit | undefined
): { sendMessage: Send; editSession: Edit | undefined } {
  const send: Send = editSession ? () => editSession.save() : sendMessage
  const { ready, clearReady, guard } = secrets
  const guarded = useLatestHandler((intent?: NativeChatComposerSendIntent) => guard(send, intent))
  useEffect(() => {
    if (!ready) {
      return
    }
    clearReady()
    // Typed on meanwhile: a half-written message stays where it is.
    if (ready.scopeKey === scopeKey && ready.text === draft) {
      guarded(ready.intent)
    }
  }, [clearReady, draft, guarded, ready, scopeKey])
  return useMemo(
    () => ({
      sendMessage: guarded,
      editSession: editSession && { ...editSession, save: () => guarded() }
    }),
    [editSession, guarded]
  )
}
