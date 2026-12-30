// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  makeAutomationResultNote,
  readAutomationResultNote,
  type AutomationResultNote
} from '../../../../../shared/bots/bot-automation-result-note'
import { NativeChatAutomationResultRow } from './NativeChatAutomationResultRow'

vi.mock('../media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => null
}))
vi.mock('@/components/bots/bot-workspace', () => ({ useBotForWorkspace: () => null }))
vi.mock('@/components/bots/use-bot-activity', () => ({
  useBotActivity: () => ({ workers: [], inProgress: [], completed: [], automations: [], waits: [] })
}))

const show = (result: string, more: Partial<AutomationResultNote> = {}) =>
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
          at: Date.now(),
          ...more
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

it.each([
  ['a limit', { code: 'runDurationCapExceeded', params: { minutes: '1' } }, '1'],
  ['somebody', { code: 'stopped' }, 'stopped']
])('says that %s ended the run, as something nobody has to repair', (_by, endedBy, word) => {
  const note = { stopped: true as const, outcome: 'couldNotFinish' as const, endedBy }
  const { container } = show('raw text of the host', note)
  expect(container.textContent).toContain('Stopped')
  expect(container.textContent).toContain(word)
  expect(container.textContent).not.toContain("couldn't finish")
  expect(container.textContent).not.toContain('raw text of the host')
})

it('keeps why a run ended when the note is read again', () => {
  const endedBy = { code: 'runDurationCapExceeded', params: { minutes: 1 } }
  const note = makeAutomationResultNote({
    automationId: 'a1',
    automationName: 'Daily sales',
    botName: 'Nora',
    runId: 'r1',
    trigger: 'schedule',
    outcome: 'couldNotFinish',
    result: 'Stopped',
    at: 1,
    stopped: true,
    endedBy
  })
  expect(readAutomationResultNote(JSON.parse(JSON.stringify(note)))?.endedBy).toEqual(endedBy)
})
