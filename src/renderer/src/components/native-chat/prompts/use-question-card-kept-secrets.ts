// Kept-secrets hook for multi-step NativeChatQuestionCard: protects typed and pasted custom answers,
// including bare secret answers when the question asks for a password, passphrase, key, or token.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import {
  applyQuestionStepSecretMarks,
  collectAllQuestionSecretValues,
  findSecretsInQuestionAnswer,
  questionContextText,
  scanQuestionStepSecrets
} from '@/lib/kept-secrets/find-secrets-in-question-answer'
import { defaultKeptSecretsClient } from '@/lib/kept-secrets/keep-secrets-client'
import { secretsOf, textWithoutSecrets } from '@/lib/kept-secrets/kept-secret-mark'
import { buildKeptSecretsNotice, type KeptSecretsNotice } from '@/lib/kept-secrets/kept-secrets-notice'
import { keepSecretsAsMarks, scheduleInputCaret } from '@/lib/kept-secrets/kept-secrets-operations'
import {
  allowSecretsAsIs,
  changeKeptSecrets,
  clearKeptSecretsScope,
  insertTextAtSelection,
  pruneKeptSecrets,
  readKeptSecrets,
  replaceKeptMarksWithValues,
  subscribeToKeptSecrets,
  type KeptInDraft,
  type KeptPasteSelection
} from '@/lib/kept-secrets/kept-secrets-state'
import type { AgentJournalFreeTextInput } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AskPrompt } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import { recordQuestionCardDraft } from './native-chat-question-draft-recovery'

const LINE_BREAKS = /[\r\n\u2028\u2029]/g

type PendingSubmit = { selections: number[][]; deliver: (safeOther: string[]) => void }

const sameStrings = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value, i) => value === right[i])

function dropMarks(marks: ReadonlyMap<string, KeptInDraft> | null): void {
  if (marks) {
    defaultKeptSecretsClient.drop([...marks.values()].map((entry) => entry.ref))
  }
}

export function useQuestionCardKeptSecrets(args: {
  prompt: AskPrompt
  index: number
  otherText: string[]
  freeTextInputs?: readonly (AgentJournalFreeTextInput | undefined)[]
  memoryKey?: string
  recoveryTarget?: { scopeKey: string; promptKey: string }
  enabled: boolean
  inputRef?: React.RefObject<HTMLTextAreaElement | null>
  typedAnswerChosen: (qi: number, sel?: number[][], oth?: string[]) => boolean
  setOtherAt: (qi: number, value: string) => void
  setOtherText: (next: string[]) => void
}): {
  handlePaste: React.ClipboardEventHandler<HTMLTextAreaElement>
  guardSubmit: (selections: number[][], otherSnapshot: string[], deliver: (safeOther: string[]) => void) => void
  notice: KeptSecretsNotice | null
  submitting: boolean
} {
  const {
    prompt, index, otherText, freeTextInputs, memoryKey, recoveryTarget, enabled,
    inputRef, typedAnswerChosen, setOtherAt, setOtherText
  } = args
  const t = useTranslate()
  const fallbackId = useId()
  const scopeKey = memoryKey ? `question-card:${memoryKey}` : `question-card:ephemeral:${fallbackId}`
  const isEphemeral = !memoryKey
  const state = useSyncExternalStore(subscribeToKeptSecrets, () => readKeptSecrets(scopeKey))
  const otherRef = useRef(otherText)
  useLayoutEffect(() => {
    otherRef.current = otherText
  }, [otherText])
  const mountedScopeRef = useRef<string | null>(scopeKey)
  const pendingSubmitRef = useRef<PendingSubmit | null>(null)
  const lastSubmitRef = useRef<PendingSubmit | null>(null)
  const pasteBusyRef = useRef(false)
  const submittingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const setSubmittingState = useCallback((next: boolean): void => {
    submittingRef.current = next
    if (mountedScopeRef.current === scopeKey) { setSubmitting(next) }
  }, [scopeKey])
  const isTypedChosen = useLatestHandler(typedAnswerChosen)
  const applyStepOther = useLatestHandler(setOtherAt)
  const applyAllOther = useLatestHandler((next: string[]) => {
    setOtherText(next)
    if (recoveryTarget) {
      recordQuestionCardDraft(
        recoveryTarget.scopeKey,
        recoveryTarget.promptKey,
        next,
        freeTextInputs?.map((input) => input?.initialValue)
      )
    }
  })

  useEffect(() => {
    mountedScopeRef.current = scopeKey
    return () => {
      mountedScopeRef.current = null
      pendingSubmitRef.current = null
      pasteBusyRef.current = false
      submittingRef.current = false
      if (isEphemeral) {
        clearKeptSecretsScope(scopeKey)
      }
    }
  }, [isEphemeral, scopeKey])

  const joinedDraft = otherText.join('\n')
  useEffect(() => pruneKeptSecrets(scopeKey, joinedDraft), [joinedDraft, scopeKey, state])

  const insertIntoStep = useLatestHandler(
    (step: number, text: string, selection?: KeptPasteSelection): string[] => {
      const normalized = freeTextInputs?.[step]?.multiline === true ? text : text.replace(LINE_BREAKS, ' ')
      const currentAll = [...otherRef.current]
      const { next, caret } = insertTextAtSelection(currentAll[step] ?? '', normalized, selection)
      currentAll[step] = next
      otherRef.current = currentAll
      applyStepOther(step, next)
      scheduleInputCaret(inputRef, () => mountedScopeRef.current === scopeKey, caret)
      return currentAll
    }
  )

  const runGuardSubmit = useLatestHandler(
    (selections: number[][], otherSnapshot: string[], deliver: (safeOther: string[]) => void): void => {
      if (submittingRef.current) { return }
      lastSubmitRef.current = { selections, deliver }
      if (!enabled) { deliver(otherSnapshot); return }
      const now = readKeptSecrets(scopeKey)
      if (pasteBusyRef.current) {
        pendingSubmitRef.current = { selections, deliver }
        setSubmittingState(true)
        return
      }
      if (now.busy || now.failed?.at === 'paste') { return }
      const { stepFinds, secrets, hosts } = scanQuestionStepSecrets({
        questions: prompt.questions,
        otherSnapshot,
        asIs: now.asIs,
        isTypedChosen: (i) => isTypedChosen(i, selections, otherSnapshot)
      })
      if (secrets.length === 0) {
        if (now.failed) { changeKeptSecrets(scopeKey, { failed: null }) }
        deliver(otherSnapshot)
        return
      }
      setSubmittingState(true)
      changeKeptSecrets(scopeKey, { busy: true, failed: null })
      const fail = (): void => {
        pendingSubmitRef.current = null
        setSubmittingState(false)
        changeKeptSecrets(scopeKey, { busy: false, failed: { at: 'send' } })
      }
      void keepSecretsAsMarks(secrets, hosts, t, defaultKeptSecretsClient).then((marks) => {
        pendingSubmitRef.current = null
        setSubmittingState(false)
        if (mountedScopeRef.current !== scopeKey) {
          dropMarks(marks)
          changeKeptSecrets(scopeKey, { busy: false })
          return
        }
        if (!marks) {
          changeKeptSecrets(scopeKey, {
            busy: false,
            failed: null,
            asIs: new Set([...readKeptSecrets(scopeKey).asIs, ...secrets.map((s) => s.value)])
          })
          if (sameStrings(otherRef.current, otherSnapshot)) { deliver(otherSnapshot) }
          return
        }
        if (!sameStrings(otherRef.current, otherSnapshot)) {
          dropMarks(marks)
          changeKeptSecrets(scopeKey, { busy: false })
          return
        }
        const latest = readKeptSecrets(scopeKey)
        const safeOther = applyQuestionStepSecretMarks({
          questions: prompt.questions,
          otherSnapshot,
          stepFinds,
          markOf: (value) => marks.get(value)?.mark,
          asIs: latest.asIs
        })
        if (!safeOther) { dropMarks(marks); fail(); return }
        otherRef.current = safeOther
        applyAllOther(safeOther)
        changeKeptSecrets(scopeKey, {
          busy: false,
          dismissed: false,
          kept: [...latest.kept, ...marks.values()]
        })
        deliver(safeOther)
      }, fail)
    }
  )

  const runKeepPaste = useLatestHandler(
    (pasted: string, selection: KeptPasteSelection | undefined, step: number): void => {
      const qText = questionContextText(prompt.questions[step])
      const found = findSecretsInQuestionAnswer(qText, pasted)
      const secrets = secretsOf(found, readKeptSecrets(scopeKey).asIs)
      if (secrets.length === 0) { insertIntoStep(step, pasted, selection); return }
      pasteBusyRef.current = true
      changeKeptSecrets(scopeKey, { busy: true, failed: null })
      void keepSecretsAsMarks(secrets, found.hosts, t, defaultKeptSecretsClient).then(
        (marks) => {
          pasteBusyRef.current = false
          if (mountedScopeRef.current !== scopeKey) {
            pendingSubmitRef.current = null
            submittingRef.current = false
            dropMarks(marks)
            changeKeptSecrets(scopeKey, { busy: false })
            return
          }
          const nextAll = marks
            ? insertIntoStep(step, textWithoutSecrets(found, ({ value }) => marks.get(value)?.mark), selection)
            : (allowSecretsAsIs(scopeKey, pasted, (text) => findSecretsInQuestionAnswer(qText, text)),
              insertIntoStep(step, pasted, selection))
          const now = readKeptSecrets(scopeKey)
          changeKeptSecrets(scopeKey, {
            busy: false,
            ...(marks ? { dismissed: false, kept: [...now.kept, ...marks.values()] } : {})
          })
          const waiting = pendingSubmitRef.current
          pendingSubmitRef.current = null
          setSubmittingState(false)
          if (waiting) { runGuardSubmit(waiting.selections, nextAll, waiting.deliver) }
        },
        () => {
          pasteBusyRef.current = false
          pendingSubmitRef.current = null
          setSubmittingState(false)
          changeKeptSecrets(scopeKey, { busy: false, failed: { at: 'paste', text: pasted, selection, step } })
        }
      )
    }
  )

  const handlePaste = useCallback<React.ClipboardEventHandler<HTMLTextAreaElement>>(
    (event) => {
      if (!enabled) { return }
      const pasted = event.clipboardData?.getData('text/plain') ?? ''
      if (!pasted) { return }
      const found = findSecretsInQuestionAnswer(questionContextText(prompt.questions[index]), pasted)
      if (secretsOf(found, readKeptSecrets(scopeKey).asIs).length === 0) { return }
      event.preventDefault()
      const el = event.currentTarget
      const currentValue = otherRef.current[index] ?? ''
      runKeepPaste(
        pasted,
        { start: el.selectionStart ?? currentValue.length, end: el.selectionEnd ?? currentValue.length },
        index
      )
    },
    [enabled, index, prompt.questions, runKeepPaste, scopeKey]
  )

  const undo = useLatestHandler((): void => {
    const now = readKeptSecrets(scopeKey)
    if (inputRef?.current?.disabled || now.busy || now.kept.length === 0) { return }
    const all = [...now.kept]
    changeKeptSecrets(scopeKey, {
      kept: [],
      asIs: new Set([...now.asIs, ...all.map((entry) => entry.value)])
    })
    const restored = otherRef.current.map((text) => replaceKeptMarksWithValues(text, all))
    otherRef.current = restored
    applyAllOther(restored)
    defaultKeptSecretsClient.drop(all.map((entry) => entry.ref))
    inputRef?.current?.focus()
  })

  const pasteAgain = useLatestHandler((text: string, asIs: boolean): void => {
    const failed = readKeptSecrets(scopeKey).failed
    const step = failed?.at === 'paste' && failed.step !== undefined ? failed.step : index
    const selection = failed?.at === 'paste' ? failed.selection : undefined
    const qText = questionContextText(prompt.questions[step])
    if (asIs) {
      allowSecretsAsIs(scopeKey, text, (source) => findSecretsInQuestionAnswer(qText, source))
      insertIntoStep(step, text, selection)
    } else {
      runKeepPaste(text, selection, step)
    }
  })

  const sendAgain = useLatestHandler((asIs: boolean): void => {
    const allowed = asIs
      ? new Set([
          ...readKeptSecrets(scopeKey).asIs,
          ...collectAllQuestionSecretValues(prompt.questions, otherRef.current)
        ])
      : undefined
    changeKeptSecrets(scopeKey, { failed: null, ...(allowed ? { asIs: allowed } : {}) })
    const last = lastSubmitRef.current
    if (last) { runGuardSubmit(last.selections, otherRef.current, last.deliver) }
  })

  const dismiss = useLatestHandler((): void => {
    changeKeptSecrets(scopeKey, { dismissed: true, failed: null })
  })

  const notice = useMemo(
    () => buildKeptSecretsNotice(state, t, { undo, dismiss, pasteAgain, sendAgain }),
    [dismiss, pasteAgain, sendAgain, state, t, undo]
  )

  return { handlePaste, guardSubmit: runGuardSubmit, notice, submitting }
}
