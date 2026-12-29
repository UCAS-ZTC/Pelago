// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PelagoPipelineScheduleTimeField,
  readWorkflowTime,
  writeWorkflowTime
} from './PelagoPipelineScheduleTimeField'

afterEach(cleanup)

describe('the time of a workflow', () => {
  it.each([
    ['@daily', { rhythm: 'daily', hour: 9, minute: 0 }],
    ['@weekdays', { rhythm: 'weekdays', hour: 9, minute: 0 }],
    ['30 18 * * 5', { rhythm: 'weekly', hour: 18, minute: 30, day: 5 }],
    ['15 * * * *', { rhythm: 'hourly', minute: 15 }]
  ] as const)('reads %s, and writing it back means the same', (cron, expected) => {
    const time = readWorkflowTime(cron)
    expect(time).toMatchObject(expected)
    expect(readWorkflowTime(writeWorkflowTime(time!))).toEqual(time)
  })

  it('leaves times written by hand alone', () => {
    expect(readWorkflowTime('0 9 1,15 * *')).toBeNull()
    expect(readWorkflowTime('*/15 * * * *')).toBeNull()
    render(<PelagoPipelineScheduleTimeField cron="0 9 1,15 * *" onChange={vi.fn()} />)
    expect(screen.getByRole('combobox', { name: 'How often' }).textContent).toContain(
      'At times you set'
    )
    expect(screen.queryByLabelText('Time')).toBeNull()
  })

  it('changes the hour without touching the days', () => {
    const onChange = vi.fn()
    render(<PelagoPipelineScheduleTimeField cron="@weekdays" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '07:45' } })
    expect(onChange).toHaveBeenCalledWith('45 7 * * 1-5')
  })
})
