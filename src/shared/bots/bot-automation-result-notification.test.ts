import { describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '../agent-session/journal/agent-session-journal-item-key'
import {
  hasStructuredAgentSessionRequest,
  latestStructuredAgentSessionFailure,
  latestStructuredAgentSessionRequest
} from '../agent-session/requests/structured-agent-session-latest-request'
import { projectStructuredAgentSessionStatusState } from '../agent-session/view/structured-agent-session-projection'
import {
  automationResultNoteBody,
  automationResultNoteClientMessageId,
  makeAutomationResultNote,
  readAutomationResultNote,
  type AutomationResultNote
} from './bot-automation-result-note'
import {
  AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS,
  actionableAutomationResultNoteOf,
  formatAutomationResultPreviewLine,
  isQuietAutomationResultNote,
  selectAutomationResultNotificationBody
} from './bot-automation-result-notification'

function makeNote(
  overrides: Partial<AutomationResultNote> & { result?: string } = {}
): AutomationResultNote {
  return makeAutomationResultNote({
    automationId: 'auto-drinks',
    automationName: '每晚饮品销量汇总',
    botName: '总助',
    runId: 'run-1',
    trigger: 'schedule',
    outcome: 'finished',
    result: '今日总销量 230 杯。',
    at: 1_700_000_000_000,
    ...overrides
  })
}

function makeNoteItem(note: AutomationResultNote, sequence = 1): AgentJournalRenderItem {
  return {
    itemId: agentJournalItemKey({
      provider: 'orca',
      clientMessageId: automationResultNoteClientMessageId(note.runId)
    }),
    sequence,
    revision: 1,
    observedAt: note.at,
    body: automationResultNoteBody(note),
    turnScope: { kind: 'thread' }
  }
}

describe('selectAutomationResultNotificationBody', () => {
  it('strips Markdown syntax and table borders cleanly', () => {
    const markdown = [
      '### 今日三种饮品销量',
      '| 饮品 | 今日 | 昨日 | 变化 |',
      '| --- | ---: | ---: | ---: |',
      '| **拿铁** | `120` | 115 | +4% |',
      '| [美式](https://example.com) | 80 | 82 | -2% |'
    ].join('\n')

    const body = selectAutomationResultNotificationBody(markdown)
    expect(body).not.toContain('###')
    expect(body).not.toContain('|')
    expect(body).not.toContain('---')
    expect(body).not.toContain('**')
    expect(body).not.toContain('`')
    expect(body).not.toContain('https://')
    expect(body).toBe('今日三种饮品销量\n饮品 · 今日 · 昨日 · 变化')
  })

  it('prioritizes lines starting with 提醒 / 注意 / ⚠ / Warning / Alert', () => {
    const salesWithAlert = [
      '### 今日三种饮品销量',
      '| 饮品 | 今日 | 昨日 | 变化 |',
      '| --- | --- | --- | --- |',
      '| 拿铁 | 120 | 115 | +4% |',
      '| 热美式 | 30 | 70 | -57% |',
      '',
      '> **提醒**：热美式比前一天少了 57%，请尽快排查原因。'
    ].join('\n')

    const zhBody = selectAutomationResultNotificationBody(salesWithAlert)
    expect(zhBody.split('\n')[0]).toBe('提醒：热美式比前一天少了 57%，请尽快排查原因。')
    expect(zhBody.split('\n')[1]).toBe('今日三种饮品销量')

    expect(
      selectAutomationResultNotificationBody('Summary line\n- 注意：库存低于安全线').split('\n')[0]
    ).toBe('注意：库存低于安全线')

    expect(
      selectAutomationResultNotificationBody('Daily metrics\n⚠️ 热美式销量下跌 57%').split('\n')[0]
    ).toBe('⚠️ 热美式销量下跌 57%')

    expect(
      selectAutomationResultNotificationBody('All jobs ran\nWarning: API latency spiked').split(
        '\n'
      )[0]
    ).toBe('Warning: API latency spiked')

    expect(
      selectAutomationResultNotificationBody('Report ready\nAlert: Disk usage at 95%').split('\n')[0]
    ).toBe('Alert: Disk usage at 95%')
  })

  it('truncates long bodies safely to at most 180 characters without splitting surrogate pairs', () => {
    const longText = `提醒：${'热美式销量大幅下降需要立即关注'.repeat(20)}`
    const body = selectAutomationResultNotificationBody(longText)
    expect(body.length).toBeLessThanOrEqual(AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS)
    expect(body.endsWith('…')).toBe(true)

    // Place a surrogate-pair emoji right across the 179/180 code-unit boundary.
    const boundary = `${'a'.repeat(178)}🔥tail`
    const clipped = selectAutomationResultNotificationBody(boundary)
    expect(clipped.length).toBeLessThanOrEqual(AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS)
    expect(clipped.endsWith('…')).toBe(true)
    // No unpaired high surrogate before the ellipsis.
    const beforeEllipsis = clipped.charCodeAt(clipped.length - 2)
    expect(beforeEllipsis < 0xd800 || beforeEllipsis > 0xdbff).toBe(true)
  })

  it('returns empty string and classifies empty or quiet-marker notes as quiet', () => {
    expect(selectAutomationResultNotificationBody('')).toBe('')
    expect(selectAutomationResultNotificationBody('   \n---\n| --- | --- |\n```')).toBe('')
    expect(selectAutomationResultNotificationBody('NO_REPLY')).toBe('')

    expect(isQuietAutomationResultNote(makeNote({ result: '' }))).toBe(true)
    expect(isQuietAutomationResultNote(makeNote({ result: '   ' }))).toBe(true)
    expect(isQuietAutomationResultNote(makeNote({ result: 'NO_REPLY' }))).toBe(true)
    expect(isQuietAutomationResultNote(makeNote({ result: 'HEARTBEAT_OK' }))).toBe(true)
    expect(isQuietAutomationResultNote(makeNote({ result: '暂无需要处理事项。' }))).toBe(true)
    expect(isQuietAutomationResultNote(makeNote({ result: '没有需要汇报的。' }))).toBe(true)
    expect(isQuietAutomationResultNote(makeNote({ result: 'Nothing to report.' }))).toBe(true)
    expect(
      isQuietAutomationResultNote(makeNote({ result: '没有需要汇报的。\n提醒：热美式少了 57%' }))
    ).toBe(false)
    expect(isQuietAutomationResultNote(makeNote({ stopped: true, outcome: 'couldNotFinish' }))).toBe(
      true
    )

    // Failed runs (not stopped) are never quiet even if their error text is empty.
    expect(isQuietAutomationResultNote(makeNote({ outcome: 'couldNotFinish', result: '' }))).toBe(
      false
    )
  })
})

describe('automation-result journal status projection (array oracle)', () => {
  it('marks an empty Home Chat idle/done with statusStartedAt = note.at and clean preview', () => {
    const note = makeNote({
      result: '| 饮品 | 销量 |\n|---|---|\n| 热美式 | 30 |\n\n提醒：热美式少了 57%',
      at: 1_700_000_500_000
    })
    const item = makeNoteItem(note, 1)

    expect(hasStructuredAgentSessionRequest([item], [])).toBe(true)
    const latest = latestStructuredAgentSessionRequest([item], [])
    expect(latest).toMatchObject({
      kind: 'automation-result',
      id: item.itemId,
      turnState: null,
      outcome: 'success',
      settledAt: note.at,
      automationResult: note
    })

    const state = projectStructuredAgentSessionStatusState([item], [])
    expect(state.summary.status).toBe('idle')
    expect(state.summary.turnOutcome).toBe('success')
    expect(state.summary.statusStartedAt).toBe(note.at)
    expect(state.summary.lastAssistantMessage).toBe(formatAutomationResultPreviewLine(note))
    expect(state.summary.lastAssistantMessage).toContain('提醒：热美式少了 57%')
  })

  it('ignores quiet and stopped automation-result notes', () => {
    const quietItem = makeNoteItem(makeNote({ runId: 'r-quiet', result: 'NO_REPLY' }), 1)
    const stoppedItem = makeNoteItem(
      makeNote({ runId: 'r-stop', outcome: 'couldNotFinish', result: 'Stopped.', stopped: true }),
      2
    )

    expect(actionableAutomationResultNoteOf(quietItem.body)).toBeNull()
    expect(actionableAutomationResultNoteOf(stoppedItem.body)).toBeNull()
    expect(hasStructuredAgentSessionRequest([quietItem, stoppedItem], [])).toBe(false)
    expect(latestStructuredAgentSessionRequest([quietItem, stoppedItem], [])).toBeNull()
  })

  it('projects couldNotFinish notes as failure without pulling prior turn failure facts', () => {
    const note = makeNote({
      runId: 'r-fail',
      outcome: 'couldNotFinish',
      result: 'Model timeout after 60s',
      at: 1_700_000_900_000
    })
    const item = makeNoteItem(note, 2)
    const state = projectStructuredAgentSessionStatusState([item], [])
    expect(state.summary.status).toBe('idle')
    expect(state.summary.turnOutcome).toBe('failure')
    expect(state.summary.statusStartedAt).toBe(note.at)
    expect(latestStructuredAgentSessionFailure([item], [])).toBeUndefined()
  })

  it('round-trips optional manual and stopped flags through readAutomationResultNote', () => {
    const manual = readAutomationResultNote(makeNote({ manual: true }))
    expect(manual?.manual).toBe(true)
    expect(manual?.stopped).toBeUndefined()

    const stopped = readAutomationResultNote(makeNote({ stopped: true }))
    expect(stopped?.stopped).toBe(true)
    expect(stopped?.manual).toBeUndefined()
  })
})
