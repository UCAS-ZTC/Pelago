// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeAutomationResultNote } from '../../../../../shared/bots/bot-automation-result-note'
import { NativeChatAutomationResultRow } from './NativeChatAutomationResultRow'

vi.mock('../media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => null
}))
vi.mock('@/components/bots/bot-workspace', () => ({ useBotForWorkspace: () => null }))
vi.mock('@/components/bots/use-bot-activity', () => ({
  useBotActivity: () => ({ workers: [], inProgress: [], completed: [], automations: [], waits: [] })
}))

const show = (result: string) =>
  render(
    <TooltipProvider>
      <NativeChatAutomationResultRow
        note={makeAutomationResultNote({
          automationId: 'a1',
          automationName: 'Daily sales',
          botName: 'Nora',
          runId: 'r1',
          trigger: 'schedule',
          outcome: 'finished',
          result,
          at: Date.now()
        })}
      />
    </TooltipProvider>
  )

afterEach(cleanup)

it('shows the result itself, not only that there is one, and folds on a click', () => {
  const { container } = show('| Drink | Cups |\n|---|---|\n| Americano | 9 |\n\nAmericano fell by 57%.')
  expect(container.querySelector('table')?.textContent).toContain('Americano')
  expect(container.textContent).toContain('fell by 57%')
  fireEvent.click(screen.getAllByRole('button')[0]!)
  expect(container.textContent).not.toContain('fell by 57%')
})

it('has nothing to open when the run ended without a word', () => {
  const { container } = show('')
  expect(container.textContent).toContain('Daily sales')
  expect(container.textContent).not.toContain('Open run')
})
