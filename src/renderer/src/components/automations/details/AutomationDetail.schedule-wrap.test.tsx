// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AutomationScheduleSummary } from './AutomationScheduleSummary'

afterEach(() => {
  cleanup()
})

describe('AutomationScheduleSummary detail wrapping and combined event wording', () => {
  it('allows multi-line wrapping instead of inline truncation when wrap is enabled for AutomationDetail', () => {
    const longEventLabel =
      'Daily at 9:00 AM · When a GitHub pull request is opened or a Linear issue changes status'
    render(
      <AutomationScheduleSummary
        rrule="FREQ=DAILY;BYHOUR=9;BYMINUTE=0"
        fallbackLabel={longEventLabel}
        wrap
      />
    )
    const textEl = screen.getByText(longEventLabel)
    expect(textEl.className).not.toContain('truncate')
    expect(textEl.className).toContain('break-words')
  })

  it('preserves extra event trigger wording from fallbackLabel when expanding a multi-time schedule', () => {
    const fiveDaily = [
      '0 8 * * *',
      '0 10 * * *',
      '0 12 * * *',
      '0 14 * * *',
      '0 16 * * *'
    ].join(' | ')
    const combinedLabel = 'Daily, 5 times · Also on Slack mentions'

    render(<AutomationScheduleSummary rrule={fiveDaily} fallbackLabel={combinedLabel} wrap />)
    fireEvent.click(screen.getByTestId('automation-schedule-expand-toggle'))

    const expandedList = screen.getByTestId('automation-schedule-expanded-list')
    expect(expandedList.textContent).toContain('Slack mentions')
  })
})
