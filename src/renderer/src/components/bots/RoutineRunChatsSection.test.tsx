// @vitest-environment happy-dom
// Renderer tests for Part III: RoutineRunChatsSection folds finished routine run chats under task/rule name
// by default and expands to open any individual run chat on click.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoutineRunTaskGroup } from '../../../../shared/bots/bot-routine-run-chats'
import { RoutineRunChatsSection } from './RoutineRunChatsSection'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, defaultValue: string, vars?: Record<string, unknown>) =>
    defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ''))
}))

afterEach(() => {
  cleanup()
})

describe('RoutineRunChatsSection', () => {
  it('renders task groups collapsed by default and expands to reveal folded run chats', () => {
    const groups: RoutineRunTaskGroup<{ id: string; title: string }>[] = [
      {
        taskKey: 'auto:daily',
        taskName: 'Morning Check',
        source: 'scheduled',
        latestFinishedAt: 2_000,
        items: [
          { id: 'c1', title: 'Morning Check #2' },
          { id: 'c2', title: 'Morning Check #1' }
        ]
      }
    ]
    const onOpen = vi.fn()
    render(
      <RoutineRunChatsSection
        groups={groups}
        renderItem={(item) => (
          <button key={item.id} type="button" onClick={() => onOpen(item.id)}>
            {item.title}
          </button>
        )}
      />
    )

    const toggle = screen.getByRole('button', { name: 'Morning Check (2)' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Morning Check #2')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByText('Morning Check #2'))
    expect(onOpen).toHaveBeenCalledWith('c1')
  })
})
