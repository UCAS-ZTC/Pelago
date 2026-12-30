// Detects secrets in a question-card answer: falls back to question context when the answer is a bare secret word.
import type { PelagoSecretFind } from '../../../../shared/ztc-bots/pelago-secret-find'
import { findSecretsInAnyLength } from './find-secrets-in-any-length'
import { secretsOf } from './kept-secret-mark'

/** Question mentions password, passphrase, or kou ling. */
const PASSWORD_QUESTION =
  /\b(?:password|passwd|passphrase|passcode|pwd)\b|\u5bc6\u7801|\u5bc6\u78bc|\u53e3\u4ee4/i
/** Question mentions API key, token, secret, mi yao, jin yao, or ling pai. */
const KEY_QUESTION =
  /\b(?:api[-_ ]?key|secret[-_ ]?key|access[-_ ]?key|(?:client|app)[-_ ]?secret|token|secret)\b|\u5bc6\u94a5|\u5bc6\u9470|\u79d8\u94a5|\u91d1\u9470|\u4ee4\u724c/i
/** Single printable-ASCII word without spaces. */
const SINGLE_ASCII_WORD = /^[\x21-\x7e]+$/

function mergeHosts(first: readonly string[], second: readonly string[]): string[] {
  if (second.length === 0) {
    return [...first]
  }
  return [...new Set([...first, ...second])].slice(0, 20)
}

function probeLine(label: 'password' | 'api_key', word: string): string {
  if (!word.includes('"') && !word.includes('\\')) {
    return `${label}: "${word}"`
  }
  if (!word.includes("'")) {
    return `${label}: '${word}'`
  }
  if (!word.includes('`')) {
    return `${label}: \`${word}\``
  }
  return `${label}: ${word}`
}

export function findSecretsInQuestionAnswer(
  questionText: string,
  answer: string
): PelagoSecretFind {
  const direct = findSecretsInAnyLength(answer)
  const questionHosts = questionText ? findSecretsInAnyLength(questionText).hosts : []
  if (secretsOf(direct).length > 0) {
    return { parts: direct.parts, hosts: mergeHosts(direct.hosts, questionHosts) }
  }
  const trimmed = answer.trim()
  if (!questionText || !trimmed || !SINGLE_ASCII_WORD.test(trimmed)) {
    return direct
  }
  const asksPassword = PASSWORD_QUESTION.test(questionText)
  const asksKey = KEY_QUESTION.test(questionText)
  if (!asksPassword && !asksKey) {
    return direct
  }
  // Delegate value validation (placeholders, already-kept codes, URLs, min lengths) to findSecrets untouched.
  const label = asksPassword ? 'password' : 'api_key'
  const probed = findSecretsInAnyLength(probeLine(label, trimmed))
  const [matched] = secretsOf(probed)
  if (!matched || matched.value !== trimmed) {
    return direct
  }
  const start = answer.indexOf(trimmed)
  const end = start + trimmed.length
  const parts: PelagoSecretFind['parts'] = []
  if (start > 0) {
    parts.push(answer.slice(0, start))
  }
  parts.push({ kind: matched.kind, value: trimmed })
  if (end < answer.length) {
    parts.push(answer.slice(end))
  }
  return { parts, hosts: mergeHosts(direct.hosts, questionHosts) }
}

export type QuestionStepSecretScan = {
  stepFinds: Map<number, PelagoSecretFind>
  secrets: ReturnType<typeof secretsOf>
  hosts: string[]
}

export function questionContextText(question: { header?: string; question?: string } | undefined): string {
  if (!question) {
    return ''
  }
  return [question.header, question.question].filter(Boolean).join('\n')
}

export function scanQuestionStepSecrets(args: {
  questions: readonly { header?: string; question?: string }[]
  otherSnapshot: readonly string[]
  asIs: ReadonlySet<string>
  isTypedChosen: (index: number) => boolean
}): QuestionStepSecretScan {
  const stepFinds = new Map<number, PelagoSecretFind>()
  const byValue = new Map<string, ReturnType<typeof secretsOf>[number]>()
  const hosts = new Set<string>()
  for (let i = 0; i < args.questions.length; i++) {
    const qText = questionContextText(args.questions[i])
    for (const host of findSecretsInAnyLength(qText).hosts) {
      hosts.add(host)
    }
    if (!args.isTypedChosen(i)) {
      continue
    }
    const found = findSecretsInQuestionAnswer(qText, args.otherSnapshot[i] ?? '')
    for (const host of found.hosts) {
      hosts.add(host)
    }
    const stepSecrets = secretsOf(found, args.asIs)
    if (stepSecrets.length > 0) {
      stepFinds.set(i, found)
      for (const secret of stepSecrets) {
        if (!byValue.has(secret.value)) {
          byValue.set(secret.value, secret)
        }
      }
    }
  }
  return { stepFinds, secrets: [...byValue.values()], hosts: [...hosts].slice(0, 20) }
}

/** Replaces secrets across scanned steps; returns null if any un-allowed secret still stands afterwards. */
export function applyQuestionStepSecretMarks(args: {
  questions: readonly { header?: string; question?: string }[]
  otherSnapshot: readonly string[]
  stepFinds: ReadonlyMap<number, PelagoSecretFind>
  markOf: (value: string) => string | undefined
  asIs: ReadonlySet<string>
}): string[] | null {
  const safeOther = [...args.otherSnapshot]
  for (const [stepIdx, found] of args.stepFinds) {
    const replaced = found.parts
      .map((part) => (typeof part === 'string' ? part : (args.markOf(part.value) ?? part.value)))
      .join('')
    const qText = questionContextText(args.questions[stepIdx])
    if (secretsOf(findSecretsInQuestionAnswer(qText, replaced), args.asIs).length > 0) {
      return null
    }
    safeOther[stepIdx] = replaced
  }
  return safeOther
}

export function collectAllQuestionSecretValues(
  questions: readonly { header?: string; question?: string }[],
  otherText: readonly string[]
): string[] {
  const values: string[] = []
  otherText.forEach((text, i) => {
    for (const secret of secretsOf(findSecretsInQuestionAnswer(questionContextText(questions[i]), text))) {
      values.push(secret.value)
    }
  })
  return values
}
