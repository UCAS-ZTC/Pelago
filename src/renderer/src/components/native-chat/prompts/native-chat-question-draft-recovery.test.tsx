// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { AgentJournalQuestion } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '../drafts/native-chat-composer-draft-store'
import { NativeChatStructuredQuestionCard } from './NativeChatStructuredQuestionCard'
import {
  formatRecoveredQuestionDraft,
  hasTrackedQuestionCardDraft,
  mergeRecoveredQuestionDraft,
  resetQuestionCardDraftRegistry,
  trackedQuestionCardDraftCount,
  useNativeChatQuestionDraftRecovery
} from './native-chat-question-draft-recovery'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

const SCOPE = 'structured-session:q-recover-test'

beforeEach(() => {
  resetQuestionCardDraftRegistry()
  updateNativeChatComposerDraft(SCOPE, { text: '', images: [] }, 'immediate')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  resetQuestionCardDraftRegistry()
  updateNativeChatComposerDraft(SCOPE, { text: '', images: [] }, 'immediate')
  vi.restoreAllMocks()
})

const sampleQuestion: AgentJournalQuestion = {
  id: 'q1',
  question: 'How should we proceed?',
  header: 'Approach',
  multiSelect: false,
  options: [
    { id: 'q1:a', label: 'Option A' },
    { id: 'q1:b', label: 'Option B' }
  ],
  freeTextQuestionId: 'q1'
}

describe('Expired / superseded question card draft recovery', () => {
  it('formats multi-step custom text while ignoring blank entries and untouched defaults', () => {
    expect(formatRecoveredQuestionDraft(['  First answer  ', '   ', 'Second answer'])).toBe(
      'First answer\n\nSecond answer'
    )
    expect(formatRecoveredQuestionDraft(['default text', 'custom'], ['default text', ''])).toBe(
      'custom'
    )
    expect(mergeRecoveredQuestionDraft('', 'Recovered note')).toBe('Recovered note')
    expect(mergeRecoveredQuestionDraft('Existing draft  \n', 'Recovered note')).toBe(
      'Existing draft\n\nRecovered note'
    )
    expect(mergeRecoveredQuestionDraft('Existing draft\n\nRecovered note', 'Recovered note')).toBe(
      'Existing draft\n\nRecovered note'
    )
  })

  it('restores custom typed answer back into composer with a gentle notice when question expires or cancels', () => {
    const toastSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')
    const onRecovered = vi.fn()
    updateNativeChatComposerDraft(SCOPE, { text: 'Earlier note', images: [] }, 'immediate')

    function Harness({ promptKey }: { promptKey: string | null }) {
      useNativeChatQuestionDraftRecovery({
        draftScopeKey: SCOPE,
        activeQuestionKey: promptKey,
        onRecovered
      })
      return promptKey ? (
        <TooltipProvider>
          <NativeChatStructuredQuestionCard
            questions={[sampleQuestion]}
            recoveryTarget={{ scopeKey: SCOPE, promptKey }}
            onAnswer={() => {}}
            onCancel={() => {}}
          />
        </TooltipProvider>
      ) : null
    }

    act(() => root.render(<Harness promptKey="item-1:1" />))
    const input = container.querySelector<HTMLTextAreaElement>('[data-native-chat-answer-field]')!
    act(() => {
      fireEvent.change(input, { target: { value: 'Please use PostgreSQL with read replicas' } })
    })

    // Question expires/cancels before submission.
    act(() => root.render(<Harness promptKey={null} />))

    expect(onRecovered).toHaveBeenCalledWith('Please use PostgreSQL with read replicas')
    expect(readNativeChatComposerDraft(SCOPE).text).toBe(
      'Earlier note\n\nPlease use PostgreSQL with read replicas'
    )
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it('restores custom draft when question is superseded by a new prompt, but NOT when explicitly submitted', () => {
    const toastSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')
    const onAnswer = vi.fn()

    function Harness({ promptKey }: { promptKey: string | null }) {
      useNativeChatQuestionDraftRecovery({
        draftScopeKey: SCOPE,
        activeQuestionKey: promptKey
      })
      return promptKey ? (
        <TooltipProvider>
          <NativeChatStructuredQuestionCard
            key={promptKey}
            questions={[sampleQuestion]}
            recoveryTarget={{ scopeKey: SCOPE, promptKey }}
            onAnswer={onAnswer}
            onCancel={() => {}}
          />
        </TooltipProvider>
      ) : null
    }

    // 1. Superseded by prompt-2 -> recovers prompt-1's custom text.
    act(() => root.render(<Harness promptKey="prompt-1:1" />))
    const input1 = container.querySelector<HTMLTextAreaElement>('[data-native-chat-answer-field]')!
    act(() => {
      fireEvent.change(input1, { target: { value: 'Custom answer 1' } })
    })
    act(() => root.render(<Harness promptKey="prompt-2:1" />))
    expect(readNativeChatComposerDraft(SCOPE).text).toBe('Custom answer 1')
    expect(toastSpy).toHaveBeenCalledTimes(1)

    // 2. Explicitly submitted prompt-2 -> does NOT append prompt-2's text into composer.
    updateNativeChatComposerDraft(SCOPE, { text: '', images: [] }, 'immediate')
    const input2 = container.querySelector<HTMLTextAreaElement>('[data-native-chat-answer-field]')!
    act(() => {
      fireEvent.change(input2, { target: { value: 'Submitted answer 2' } })
    })
    const submitBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Submit')
    )!
    act(() => submitBtn.click())
    expect(onAnswer).toHaveBeenCalledTimes(1)

    act(() => root.render(<Harness promptKey={null} />))
    expect(readNativeChatComposerDraft(SCOPE).text).toBe('')
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it('cleans up tracked activeQuestionDrafts entries on chat switch and unmount without leaking', () => {
    const scopeA = 'structured-session:q-cleanup-a'
    const scopeB = 'structured-session:q-cleanup-b'

    function Harness({ scopeKey, promptKey }: { scopeKey: string; promptKey: string | null }) {
      useNativeChatQuestionDraftRecovery({
        draftScopeKey: scopeKey,
        activeQuestionKey: promptKey
      })
      return promptKey ? (
        <TooltipProvider>
          <NativeChatStructuredQuestionCard
            key={`${scopeKey}:${promptKey}`}
            questions={[sampleQuestion]}
            recoveryTarget={{ scopeKey, promptKey }}
            onAnswer={() => {}}
            onCancel={() => {}}
          />
        </TooltipProvider>
      ) : null
    }

    act(() => root.render(<Harness scopeKey={scopeA} promptKey="q-a:1" />))
    const inputA = container.querySelector<HTMLTextAreaElement>('[data-native-chat-answer-field]')!
    act(() => {
      fireEvent.change(inputA, { target: { value: 'Draft in chat A' } })
    })
    expect(hasTrackedQuestionCardDraft(scopeA, 'q-a:1')).toBe(true)

    // Switch to chat B -> chat A's tracked draft is cleared (not leaked, not restored into B).
    act(() => root.render(<Harness scopeKey={scopeB} promptKey="q-b:1" />))
    expect(hasTrackedQuestionCardDraft(scopeA, 'q-a:1')).toBe(false)
    expect(readNativeChatComposerDraft(scopeB).text).toBe('')

    const inputB = container.querySelector<HTMLTextAreaElement>('[data-native-chat-answer-field]')!
    act(() => {
      fireEvent.change(inputB, { target: { value: 'Draft in chat B' } })
    })
    expect(hasTrackedQuestionCardDraft(scopeB, 'q-b:1')).toBe(true)

    // Unmount pane -> remaining tracked draft is cleaned up completely.
    act(() => root.unmount())
    expect(hasTrackedQuestionCardDraft(scopeB, 'q-b:1')).toBe(false)
    expect(trackedQuestionCardDraftCount()).toBe(0)

    // Re-create root for afterEach cleanup.
    root = createRoot(container)
  })
})
