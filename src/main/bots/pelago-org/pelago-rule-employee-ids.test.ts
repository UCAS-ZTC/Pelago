import { describe, expect, it } from 'vitest'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'
import { routesWithEmployeeIds } from './pelago-governance-route-scope'

const bots = [
  { id: 'b1', name: 'Ada' },
  { id: 'b2', name: 'Sam' },
  { id: 'b3', name: 'sam' }
]
const wake = (botId: string): ZtcEventRoute =>
  ({ id: 'r', name: 'Wake', action: { kind: 'wake_bot', botId, promptTemplate: 'x' } }) as ZtcEventRoute
const idOf = (botId: string): unknown => {
  const { action } = routesWithEmployeeIds([wake(botId)], bots)[0]!
  return action.kind === 'wake_bot' ? action.botId : null
}

describe('an event rule written with a name', () => {
  it('is kept with the id, so renaming the employee does not break it', () => {
    expect(idOf(' ada ')).toBe('b1')
    expect(idOf('b1')).toBe('b1')
  })

  it('keeps what is no single name: a role, two people of one name, somebody unknown', () => {
    for (const target of ['$chief', 'Sam', 'Nobody']) {
      expect(idOf(target)).toBe(target)
    }
  })
})
