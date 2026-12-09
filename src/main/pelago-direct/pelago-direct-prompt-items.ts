// Canonical approval/question journal card builders and pre-commit response validator.
import type {
  AgentJournalApprovalItem,
  AgentJournalPromptOption,
  AgentJournalQuestion,
  AgentJournalQuestionItem,
  AgentJournalResolution
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionPromptResponse } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { boundJournalPromptBody } from '../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'

const PENDING_RESOLUTION: AgentJournalResolution = {
  state: 'pending',
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
}

export const DIRECT_APPROVAL_OPTIONS: readonly AgentJournalPromptOption[] = [
  { id: 'allow_once', label: 'Allow once', intent: 'allow_once' },
  { id: 'allow_always', label: 'Allow for session', intent: 'allow_always' },
  { id: 'reject_once', label: 'Deny', intent: 'reject_once' }
]
const VALID_APPROVAL_OPTION_IDS = new Set(['allow_once', 'allow_always', 'reject_once'])

/** Builds a bounded approval item (`subject` intentionally omitted so renderer uses default card). */
export function buildDirectApprovalItem(params: {
  toolName: string
  title: string
  detail: string
  blockedPath?: string
  description?: string
}): AgentJournalApprovalItem {
  return boundJournalPromptBody({
    kind: 'approval',
    title: params.title,
    toolName: params.toolName,
    ...(params.description ? { description: params.description } : {}),
    ...(params.blockedPath ? { blockedPath: params.blockedPath } : {}),
    detail: params.detail,
    options: [...DIRECT_APPROVAL_OPTIONS],
    resolution: { ...PENDING_RESOLUTION }
  })
}

export function buildDirectQuestionItem(params: {
  question: string
  header?: string
  options?: readonly { id?: string; label: string; description?: string }[]
  multiSelect?: boolean
  allowFreeText?: boolean
}): {
  body: AgentJournalQuestionItem
  questionId: string
  allowFreeText: boolean
  optionLabels: ReadonlyMap<string, string>
} {
  const qId = 'q1'
  const seenIds = new Set<string>()
  const optionLabels = new Map<string, string>()
  const mappedOptions: AgentJournalPromptOption[] = []
  for (const opt of params.options ?? []) {
    const label = opt.label.trim()
    if (!label) {
      continue
    }
    const baseId = opt.id?.trim() || `opt-${mappedOptions.length + 1}`
    let id = baseId
    let suffix = 2
    while (seenIds.has(id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    seenIds.add(id)
    optionLabels.set(id, label)
    mappedOptions.push({
      id,
      label,
      ...(opt.description?.trim() ? { description: opt.description.trim() } : {})
    })
  }
  const allowFreeText = params.allowFreeText !== false || mappedOptions.length === 0
  const structured: AgentJournalQuestion = {
    id: qId,
    question: params.question,
    ...(params.header?.trim() ? { header: params.header.trim() } : {}),
    multiSelect: Boolean(params.multiSelect),
    options: mappedOptions,
    ...(allowFreeText ? { freeTextQuestionId: qId, freeTextInput: { multiline: false } } : {})
  }
  return {
    questionId: qId,
    allowFreeText,
    optionLabels,
    body: boundJournalPromptBody({
      kind: 'question',
      question: params.question,
      options: mappedOptions,
      questions: [structured],
      ...(allowFreeText ? { freeTextQuestionId: qId, freeTextInput: { multiline: false } } : {}),
      resolution: { ...PENDING_RESOLUTION }
    })
  }
}

export function validateDirectPromptResponse(
  entry:
    | { kind: 'approval' }
    | { kind: 'question'; allowFreeText: boolean; optionLabels: ReadonlyMap<string, string> },
  response: AgentSessionPromptResponse
): boolean {
  if (entry.kind === 'approval') {
    return response.kind === 'option' && VALID_APPROVAL_OPTION_IDS.has(response.optionId)
  }
  if (response.kind === 'option') {
    const opt = response.optionId.trim()
    if (!opt) {
      return false
    }
    if (entry.optionLabels.has(opt)) {
      return true
    }
    return entry.allowFreeText && opt.startsWith('q1:') && opt.slice(3).trim().length > 0
  }
  if (response.answers.length === 0) {
    return false
  }
  return response.answers.some((ans) => {
    const validIds = ans.optionIds.filter((id) => entry.optionLabels.has(id))
    const hasOther = entry.allowFreeText && Boolean(ans.other?.trim())
    return (ans.optionIds.length > 0 && validIds.length === ans.optionIds.length) || hasOther
  })
}
