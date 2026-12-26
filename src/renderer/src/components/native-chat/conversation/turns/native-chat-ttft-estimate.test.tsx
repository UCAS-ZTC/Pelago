// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  formatEstimatedContextTokenCount,
  liveTurnHasFirstOutput,
  shouldShowTtftContextEstimate,
  TTFT_SILENCE_THRESHOLD_SECONDS
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-ttft-estimate'
import {
  PULL_REQUEST_EVENT_PRESENTATION,
  withoutPullRequestEventRows
} from '../../../../../../shared/native-chat/transcript/notices/native-chat-pull-request-event'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { NativeChatWorkingStatus } from './NativeChatWorkingStatus'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

describe('Local slow-model TTFT silence context token estimate', () => {
  it('formats token counts cleanly and enforces the >10s TTFT silence threshold', () => {
    expect(formatEstimatedContextTokenCount(0)).toBe('')
    expect(formatEstimatedContextTokenCount(850)).toBe('850')
    expect(formatEstimatedContextTokenCount(21_840)).toBe('21.8K')
    expect(formatEstimatedContextTokenCount(1_250_000)).toBe('1.25M')

    expect(
      shouldShowTtftContextEstimate({
        active: true,
        awaitingFirstToken: true,
        elapsedSeconds: TTFT_SILENCE_THRESHOLD_SECONDS,
        estimatedContextTokens: 21_840
      })
    ).toBe(false)

    expect(
      shouldShowTtftContextEstimate({
        active: true,
        awaitingFirstToken: true,
        elapsedSeconds: TTFT_SILENCE_THRESHOLD_SECONDS + 1,
        estimatedContextTokens: 21_840
      })
    ).toBe(true)

    expect(
      shouldShowTtftContextEstimate({
        active: true,
        awaitingFirstToken: false,
        elapsedSeconds: 25,
        estimatedContextTokens: 21_840
      })
    ).toBe(false)

    expect(liveTurnHasFirstOutput([{ role: 'user' }], ['t1'], 't1', false)).toBe(false)
    expect(
      liveTurnHasFirstOutput([{ role: 'user' }, { role: 'assistant' }], ['t1', 't1'], 't1', false)
    ).toBe(true)

    // When PR/CI event rows are filtered out, pairing filtered `rows` (`shown.messages`) with
    // `shown.turnKeys` aligns indices 1:1 and clears awaitingFirstToken on the first assistant row.
    const rawMessages: NativeChatMessage[] = [
      {
        id: 'ci-1',
        role: 'system',
        timestamp: 1000,
        source: 'transcript',
        blocks: [
          { type: 'text', text: 'CI passed', presentation: PULL_REQUEST_EVENT_PRESENTATION }
        ]
      },
      {
        id: 'u-1',
        role: 'user',
        timestamp: 1001,
        source: 'transcript',
        blocks: [{ type: 'text', text: 'Hello' }]
      },
      {
        id: 'a-1',
        role: 'assistant',
        timestamp: 1002,
        source: 'transcript',
        blocks: [{ type: 'text', text: 'Hi!' }]
      }
    ]
    const rawTurnKeys = [undefined, 't-live', 't-live']
    const shown = withoutPullRequestEventRows({ messages: rawMessages, turnKeys: rawTurnKeys })
    expect(shown.messages).toHaveLength(2)
    expect(shown.turnKeys).toHaveLength(2)
    expect(liveTurnHasFirstOutput(shown.messages, shown.turnKeys, 't-live', false)).toBe(true)
    // Regression guard: unfiltered `rawMessages` paired with filtered `shown.turnKeys` shifts indices and misses `a-1`.
    expect(liveTurnHasFirstOutput(rawMessages, shown.turnKeys, 't-live', false)).toBe(false)
  })

  it('displays · ~XX.XK tokens beside the live stopwatch after >10s of TTFT silence and hides once output arrives', () => {
    const startedAt = Date.now()
    act(() => {
      root.render(
        <NativeChatWorkingStatus
          startedAt={startedAt}
          estimatedContextTokens={21_840}
          awaitingFirstToken={true}
        />
      )
    })

    // At 0s and 10s: hidden.
    expect(container.querySelector('[data-native-chat-ttft-estimate]')).toBeNull()
    act(() => vi.advanceTimersByTime(10_000))
    expect(container.querySelector('[data-native-chat-ttft-estimate]')).toBeNull()

    // At 11s (>10s): shown alongside live tabular-nums stopwatch.
    act(() => vi.advanceTimersByTime(1_000))
    const badge = container.querySelector('[data-native-chat-ttft-estimate="true"]')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toBe('· ~21.8K tokens')

    // Once first token arrives (awaitingFirstToken=false): disappears immediately.
    act(() => {
      root.render(
        <NativeChatWorkingStatus
          startedAt={startedAt}
          estimatedContextTokens={21_840}
          awaitingFirstToken={false}
        />
      )
    })
    expect(container.querySelector('[data-native-chat-ttft-estimate]')).toBeNull()

    // Once turn settles: never shown.
    act(() => {
      root.render(
        <NativeChatWorkingStatus
          startedAt={startedAt}
          workedSeconds={18}
          estimatedContextTokens={21_840}
          awaitingFirstToken={true}
        />
      )
    })
    expect(container.querySelector('[data-native-chat-ttft-estimate]')).toBeNull()
  })
})
