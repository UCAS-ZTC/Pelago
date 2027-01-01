// Regression test for D126:
// Pausing an employee via bots.update must catch async rejections from pelagoOrg.onBotUnavailable
// instead of emitting an unhandledRejection in main/orcad.
import { describe, expect, it, vi } from 'vitest'
import { BOT_METHODS } from './bots'
import type { RpcContext } from '../core'

describe('bots.update pause handles pelagoOrg.onBotUnavailable rejection (D126)', () => {
  it('completes pausing a bot without emitting an unhandledRejection when pelagoOrg.onBotUnavailable rejects', async () => {
    const updateMethod = BOT_METHODS.find((m) => m.name === 'bots.update')!
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const pausedBot = {
        id: 'bot-pause-1',
        name: 'Researcher',
        agent: 'pelago-direct',
        paused: true,
        folderWorkspaceId: 'fw-pause-1',
        members: []
      }
      const onPipelinesUnavailable = vi.fn()
      const orgCalls: { botId: string; reason: string }[] = []
      const context = {
        caller: { kind: 'desktop' },
        runtime: {
          bots: {
            update: vi.fn(async () => pausedBot),
            list: () => [pausedBot]
          },
          getExistingOrchestrationDb: () => null,
          pelagoOrg: {
            // Plain async function (not vi.fn) so V8 does not suppress unhandledRejection via mock tracking.
            onBotUnavailable: async (botId: string, reason: string) => {
              orgCalls.push({ botId, reason })
              throw new Error('org store unavailable during pause')
            }
          },
          pelagoPipelines: {
            onBotUnavailable: onPipelinesUnavailable
          }
        }
      } as unknown as RpcContext

      const res = await updateMethod.handler(
        { botId: pausedBot.id, updates: { paused: true } } as never,
        context
      )
      // Yield to the next check phase so any unhandled rejection surfaces immediately.
      await new Promise<void>((resolve) => setImmediate(resolve))

      expect(res).toMatchObject({ bot: pausedBot })
      expect(orgCalls).toEqual([{ botId: pausedBot.id, reason: 'Researcher was paused.' }])
      expect(onPipelinesUnavailable).toHaveBeenCalledWith(pausedBot.id, 'Researcher was paused.')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      warnSpy.mockRestore()
    }
  })
})
