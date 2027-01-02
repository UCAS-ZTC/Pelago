// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DataMovePanel } from './DataMovePanel'

afterEach(cleanup)

it('shows the numbers, a counted bar and the main button first', () => {
  const onAct = vi.fn()
  render(
    <DataMovePanel
      onAct={onAct}
      view={{
        lang: 'zh',
        title: '正在迁移公司数据',
        text: '复制文件',
        facts: [{ label: '大小', value: '2 GB' }],
        percent: 40,
        progress: '800 MB / 2 GB',
        buttons: [
          { act: 'hold', label: '暂停' },
          { act: 'later', label: '稍后' }
        ]
      }}
    />
  )
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40')
  expect(screen.getByText('2 GB')).toBeTruthy()
  const buttons = screen.getAllByRole('button')
  expect(buttons.map((button) => button.textContent)).toEqual(['暂停', '稍后'])
  fireEvent.click(buttons[1])
  expect(onAct).toHaveBeenCalledWith('later')
})
