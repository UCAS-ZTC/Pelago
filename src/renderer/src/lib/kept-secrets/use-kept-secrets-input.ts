// Reusable kept-secrets hook for standard text inputs (textarea / input): paste-time keeping, send-time guard, undo.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { PelagoSecretFind } from '../../../../shared/ztc-bots/pelago-secret-find'
import { findSecretsInAnyLength } from './find-secrets-in-any-length'
import { defaultKeptSecretsClient, type KeptSecretsClient } from './keep-secrets-client'
import { secretsOf, textWithoutSecrets } from './kept-secret-mark'
import { buildKeptSecretsNotice, type KeptSecretsNotice } from './kept-secrets-notice'
import { keepSecretsAsMarks, scheduleInputCaret } from './kept-secrets-operations'
import {
  allowSecretsAsIs,
  changeKeptSecrets,
  insertTextAtSelection,
  pruneKeptSecrets,
  readKeptSecrets,
  replaceKeptMarksWithValues,
  subscribeToKeptSecrets,
  type KeptPasteSelection
} from './kept-secrets-state'

export type UseKeptSecretsInputArgs = {
  scopeKey: string
  enabled: boolean
  value: string
  /** Optional synchronous reader for external stores so async callbacks never read stale React state. */
  getValue?: () => string
  setValue: (next: string) => void
  inputRef: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>
  /** Replace pasted secrets immediately rather than waiting until submit. */
  keepOnPaste?: boolean
  normalizeInsertedText?: (text: string) => string
  find?: (text: string) => PelagoSecretFind
  client?: KeptSecretsClient
}

export type KeptSecretsInputController = {
  handlePaste: React.ClipboardEventHandler<HTMLTextAreaElement | HTMLInputElement>
  /** Keeps any remaining secrets before invoking `send` with the safe text; stays synchronous when none are found. */
  guardSend: (send: (safeText: string) => void) => void
  notice: KeptSecretsNotice | null
  busy: boolean
}

export function useKeptSecretsInput(args: UseKeptSecretsInputArgs): KeptSecretsInputController {
  const {
    scopeKey,
    enabled,
    value,
    getValue,
    setValue,
    inputRef,
    keepOnPaste = true,
    normalizeInsertedText,
    find = findSecretsInAnyLength,
    client = defaultKeptSecretsClient
  } = args
  const t = useTranslate()
  const state = useSyncExternalStore(subscribeToKeptSecrets, () => readKeptSecrets(scopeKey))
  const valueRef = useRef(value)
  useLayoutEffect(() => {
    valueRef.current = value
  }, [value])
  const mountedScopeRef = useRef<string | null>(scopeKey)
  const pendingSendRef = useRef<((safeText: string) => void) | null>(null)
  const lastSendRef = useRef<((safeText: string) => void) | null>(null)
  const readCurrent = useLatestHandler(() => (getValue ? getValue() : valueRef.current))
  const applyValue = useLatestHandler(setValue)
  const findLatest = useLatestHandler(find)
  const normalizeLatest = useLatestHandler((text: string) =>
    normalizeInsertedText ? normalizeInsertedText(text) : text
  )

  useEffect(() => {
    mountedScopeRef.current = scopeKey
    return () => {
      mountedScopeRef.current = null
      pendingSendRef.current = null
    }
  }, [scopeKey])

  useEffect(() => pruneKeptSecrets(scopeKey, value), [scopeKey, value, state])

  const insertIntoBox = useLatestHandler((text: string, selection?: KeptPasteSelection): string => {
    const { next, caret } = insertTextAtSelection(readCurrent(), normalizeLatest(text), selection)
    valueRef.current = next
    applyValue(next)
    scheduleInputCaret(inputRef, () => mountedScopeRef.current === scopeKey, caret)
    return next
  })

  const runGuardSend = useLatestHandler((send: (safeText: string) => void): void => {
    lastSendRef.current = send
    const current = readCurrent()
    if (!enabled) {
      send(current)
      return
    }
    const now = readKeptSecrets(scopeKey)
    if (now.busy) {
      pendingSendRef.current = send
      return
    }
    if (now.failed?.at === 'paste') {
      return
    }
    const found = findLatest(current)
    const secrets = secretsOf(found, now.asIs)
    if (secrets.length === 0) {
      if (now.failed) {
        changeKeptSecrets(scopeKey, { failed: null })
      }
      send(current)
      return
    }
    changeKeptSecrets(scopeKey, { busy: true, failed: null })
    const fail = (): void => {
      changeKeptSecrets(scopeKey, { busy: false, failed: { at: 'send' } })
    }
    void keepSecretsAsMarks(secrets, found.hosts, t, client).then((marks) => {
      if (mountedScopeRef.current !== scopeKey) {
        if (marks) {
          client.drop([...marks.values()].map((entry) => entry.ref))
        }
        changeKeptSecrets(scopeKey, { busy: false })
        return
      }
      if (!marks) {
        changeKeptSecrets(scopeKey, { busy: false })
        allowSecretsAsIs(scopeKey, current, findLatest)
        if (readCurrent() === current) {
          send(current)
        }
        return
      }
      const kept = [...marks.values()]
      // User kept typing while keeping was in flight: keep the draft untouched and drop unused refs.
      if (readCurrent() !== current) {
        client.drop(kept.map((entry) => entry.ref))
        changeKeptSecrets(scopeKey, { busy: false })
        return
      }
      const replaced = textWithoutSecrets(found, ({ value: v }) => marks.get(v)?.mark)
      const latest = readKeptSecrets(scopeKey)
      if (secretsOf(findLatest(replaced), latest.asIs).length > 0) {
        client.drop(kept.map((entry) => entry.ref))
        fail()
        return
      }
      valueRef.current = replaced
      applyValue(replaced)
      changeKeptSecrets(scopeKey, { busy: false, dismissed: false, kept: [...latest.kept, ...kept] })
      send(replaced)
    }, fail)
  })

  const runKeepPaste = useLatestHandler(
    (pasted: string, selection: KeptPasteSelection | undefined): void => {
      const found = findLatest(pasted)
      const secrets = secretsOf(found, readKeptSecrets(scopeKey).asIs)
      if (secrets.length === 0) {
        insertIntoBox(pasted, selection)
        return
      }
      changeKeptSecrets(scopeKey, { busy: true, failed: null })
      void keepSecretsAsMarks(secrets, found.hosts, t, client).then(
        (marks) => {
          if (mountedScopeRef.current !== scopeKey) {
            if (marks) {
              client.drop([...marks.values()].map((entry) => entry.ref))
            }
            changeKeptSecrets(scopeKey, { busy: false })
            return
          }
          if (!marks) {
            changeKeptSecrets(scopeKey, { busy: false })
            allowSecretsAsIs(scopeKey, pasted, findLatest)
            insertIntoBox(pasted, selection)
          } else {
            insertIntoBox(
              textWithoutSecrets(found, ({ value: v }) => marks.get(v)?.mark),
              selection
            )
            const now = readKeptSecrets(scopeKey)
            changeKeptSecrets(scopeKey, {
              busy: false,
              dismissed: false,
              kept: [...now.kept, ...marks.values()]
            })
          }
          const waitingSend = pendingSendRef.current
          pendingSendRef.current = null
          if (waitingSend) {
            runGuardSend(waitingSend)
          }
        },
        () => {
          pendingSendRef.current = null
          changeKeptSecrets(scopeKey, { busy: false, failed: { at: 'paste', text: pasted, selection } })
        }
      )
    }
  )

  const handlePaste = useCallback<KeptSecretsInputController['handlePaste']>(
    (event) => {
      if (!enabled || !keepOnPaste) {
        return
      }
      const pasted = event.clipboardData?.getData('text/plain') ?? ''
      if (!pasted || secretsOf(findLatest(pasted), readKeptSecrets(scopeKey).asIs).length === 0) {
        return
      }
      event.preventDefault()
      const el = event.currentTarget
      runKeepPaste(pasted, {
        start: el.selectionStart ?? readCurrent().length,
        end: el.selectionEnd ?? readCurrent().length
      })
    },
    [enabled, findLatest, keepOnPaste, readCurrent, runKeepPaste, scopeKey]
  )

  const undo = useLatestHandler((): void => {
    const now = readKeptSecrets(scopeKey)
    if (inputRef.current?.disabled || now.busy || now.kept.length === 0) {
      return
    }
    const all = [...now.kept]
    changeKeptSecrets(scopeKey, {
      kept: [],
      asIs: new Set([...now.asIs, ...all.map((entry) => entry.value)])
    })
    const restored = replaceKeptMarksWithValues(readCurrent(), all)
    valueRef.current = restored
    applyValue(restored)
    client.drop(all.map((entry) => entry.ref))
    inputRef.current?.focus()
  })

  const pasteAgain = useLatestHandler((text: string, asIs: boolean): void => {
    const failed = readKeptSecrets(scopeKey).failed
    const selection = failed?.at === 'paste' ? failed.selection : undefined
    if (asIs) {
      allowSecretsAsIs(scopeKey, text, findLatest)
      insertIntoBox(text, selection)
    } else {
      runKeepPaste(text, selection)
    }
  })

  const sendAgain = useLatestHandler((asIs: boolean): void => {
    changeKeptSecrets(scopeKey, { failed: null })
    if (asIs) {
      allowSecretsAsIs(scopeKey, readCurrent(), findLatest)
    }
    if (lastSendRef.current) {
      runGuardSend(lastSendRef.current)
    }
  })

  const dismiss = useLatestHandler((): void => {
    changeKeptSecrets(scopeKey, { dismissed: true, failed: null })
  })

  const notice = useMemo(
    () => buildKeptSecretsNotice(state, t, { undo, dismiss, pasteAgain, sendAgain }),
    [dismiss, pasteAgain, sendAgain, state, t, undo]
  )

  return { handlePaste, guardSend: runGuardSend, notice, busy: state.busy }
}
